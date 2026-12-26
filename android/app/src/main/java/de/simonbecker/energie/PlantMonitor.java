package de.simonbecker.energie;

import java.io.IOException;
import java.time.DayOfWeek;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.time.temporal.TemporalAdjusters;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.TreeMap;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Was der Hintergrunddienst aus den Daten des FEMS macht. Ohne Android-Abhängigkeit und damit testbar. */
final class PlantMonitor {

    static final int WARNING = 2, FAULT = 3;
    static final int NIGHTS = 14;

    /** Energiesummen in Wh. */
    record Energy(double pv, double load, double buy, double sell) {}

    /** Zeitraum eines Berichts und der davor; `key` verhindert doppelte Berichte. */
    record Period(String key, String title, LocalDate from, LocalDate to, LocalDate beforeFrom, LocalDate beforeTo, String beforeName) {}

    private PlantMonitor() {}

    // ---------- Störung ----------

    static int state(FemsSession fems) throws IOException, JSONException, InterruptedException {
        return fems.values(List.of("_sum/State")).optInt("_sum/State", 0);
    }

    static Message fault(FemsSession fems, int level) throws InterruptedException {
        List<String> names = new ArrayList<>();
        try {
            JSONObject components = fems.rpc("getEdgeConfig", new JSONObject()).getJSONObject("components");
            List<String> ids = new ArrayList<>();
            components.keys().forEachRemaining(id -> {
                JSONObject properties = components.optJSONObject(id) == null ? null : components.optJSONObject(id).optJSONObject("properties");
                if (!id.equals("_sum") && (properties == null || properties.optBoolean("enabled", true))) ids.add(id);
            });
            JSONObject states = fems.values(ids.stream().map(id -> id + "/State").toList());
            for (String id : ids) {
                if (states.optInt(id + "/State", 0) < level) continue;
                String alias = components.getJSONObject(id).optString("alias");
                names.add(alias.isEmpty() ? id : alias);
            }
        } catch (IOException | JSONException e) {
            // Ohne Einzelheiten melden ist besser als gar nicht.
        }
        Collections.sort(names);
        String where = names.isEmpty() ? "" : "Betroffen: " + String.join(", ", names.subList(0, Math.min(3, names.size())))
            + (names.size() > 3 ? " und weitere" : "") + ". ";
        return new Message(level >= FAULT ? "Deine Anlage meldet eine Störung" : "Deine Anlage meldet eine Warnung", where + "Einzelheiten stehen in der App.");
    }

    // ---------- Berichte ----------

    static Period lastWeek(LocalDate today) {
        LocalDate monday = today.with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY));
        LocalDate from = monday.minusWeeks(1), to = monday.minusDays(1);
        DateTimeFormatter day = DateTimeFormatter.ofPattern("d. MMMM", Locale.GERMANY);
        return new Period("week:" + monday, "Wochenbericht " + day.format(from) + " – " + day.format(to), from, to,
            from.minusWeeks(1), from.minusDays(1), "zur Vorwoche");
    }

    static Period lastMonth(LocalDate today) {
        LocalDate first = today.withDayOfMonth(1), from = first.minusMonths(1);
        return new Period("month:" + first, "Monatsbericht " + DateTimeFormatter.ofPattern("MMMM yyyy", Locale.GERMANY).format(from),
            from, first.minusDays(1), from.minusMonths(1), from.minusDays(1), "zum Vormonat");
    }

    /** Liefert null, wenn das FEMS für den Zeitraum keine Werte hat. */
    static Energy energy(FemsSession fems, LocalDate from, LocalDate to, ZoneId zone) throws IOException, JSONException, InterruptedException {
        List<String> channels = List.of("_sum/ProductionActiveEnergy", "_sum/ConsumptionActiveEnergy", "_sum/GridBuyActiveEnergy", "_sum/GridSellActiveEnergy");
        JSONObject data = fems.rpc("queryHistoricTimeseriesEnergy", range(from, to, zone).put("channels", new JSONArray(channels))).optJSONObject("data");
        if (data == null || data.isNull(channels.get(1))) return null;
        double[] v = channels.stream().mapToDouble(c -> Math.max(0, data.optDouble(c, 0))).toArray();
        return new Energy(v[0], v[1], v[2], v[3]);
    }

    /** @param before null, wenn es keinen Vergleich gibt; prices {buy, sell} in ct/kWh oder null */
    static Message report(Period period, Energy now, Energy before, JSONObject prices) {
        StringBuilder text = new StringBuilder("Erzeugt ").append(kwh(now.pv)).append(before == null ? "" : change(now.pv, before.pv))
            .append(", verbraucht ").append(kwh(now.load)).append(before == null ? "" : change(now.load, before.load)).append(".");
        if (now.load > 0) text.append(" Autarkie ").append(Math.round(Math.max(0, 100 * (1 - now.buy / now.load)))).append(" %");
        if (prices != null) {
            double euro = ((now.load - now.buy) * prices.optDouble("buy", 0) + now.sell * prices.optDouble("sell", 0)) / 100000;
            text.append(now.load > 0 ? ", gespart " : " Gespart ").append(String.format(Locale.GERMANY, "%,.2f €", euro));
        }
        if (text.charAt(text.length() - 1) != '.') text.append(".");
        if (before != null && (before.pv > 0 || before.load > 0)) text.append(" Prozentwerte im Vergleich ").append(period.beforeName).append(".");
        return new Message(period.title, text.toString());
    }

    private static String kwh(double wh) {
        return String.format(Locale.GERMANY, "%,.0f kWh", wh / 1000);
    }

    private static String change(double now, double before) {
        if (before <= 0) return "";
        long percent = Math.round(100 * (now - before) / before);
        return " (" + (percent < 0 ? "−" : "+") + Math.abs(percent) + " %)";
    }

    // ---------- Ungewöhnlicher Verbrauch ----------

    /** Grundverbrauch je Nacht in W, die letzte zuletzt: kleinstes Stundenmittel zwischen 0 und 5 Uhr. */
    static TreeMap<LocalDate, Double> nights(FemsSession fems, LocalDate today, ZoneId zone) throws IOException, JSONException, InterruptedException {
        String channel = "_sum/ConsumptionActivePower";
        JSONObject r = fems.rpc("queryHistoricTimeseriesData", range(today.minusDays(NIGHTS), today, zone).put("channels", new JSONArray().put(channel))
            .put("resolution", new JSONObject().put("value", 1).put("unit", "Hours")));
        JSONArray times = r.getJSONArray("timestamps"), values = r.getJSONObject("data").getJSONArray(channel);
        TreeMap<LocalDate, Double> nights = new TreeMap<>();
        for (int i = 0; i < times.length(); i++) {
            ZonedDateTime time = Instant.from(DateTimeFormatter.ISO_OFFSET_DATE_TIME.parse(times.getString(i))).atZone(zone);
            if (time.getHour() < 5 && !values.isNull(i)) nights.merge(time.toLocalDate(), values.getDouble(i), Math::min);
        }
        return nights;
    }

    /** Meldet, wenn die letzte Nacht deutlich über dem Üblichen (Median) liegt; sonst null. */
    static Message unusual(TreeMap<LocalDate, Double> nights, LocalDate today) {
        Double last = nights.get(today);
        double[] usual = nights.headMap(today).values().stream().mapToDouble(v -> v).sorted().toArray();
        if (last == null || usual.length < 5) return null;
        double median = Arrays.stream(usual, (usual.length - 1) / 2, usual.length / 2 + 1).average().orElse(0);
        if (last < median * 1.5 || last < median + 100) return null;
        return new Message("Nachts wurde mehr Strom verbraucht als sonst", String.format(Locale.GERMANY,
            "Letzte Nacht lief das Haus nie unter %,.0f W, üblich sind etwa %,.0f W. Ist noch ein Gerät an?", last, median));
    }

    private static JSONObject range(LocalDate from, LocalDate to, ZoneId zone) throws JSONException {
        return new JSONObject().put("timezone", zone.getId()).put("fromDate", from.toString()).put("toDate", to.toString());
    }
}
