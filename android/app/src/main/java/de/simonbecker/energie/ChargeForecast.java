package de.simonbecker.energie;

import java.time.DayOfWeek;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.time.ZonedDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.TreeMap;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Ladetipp für die Benachrichtigung im Hintergrund, wenn die Weboberfläche nicht läuft.
 * Gleiche Rechnung wie predict, summarize und chargeTip in www/js/forecast.js.
 */
final class ChargeForecast {

    record Tip(String title, String text) {}

    private record Day(LocalDate date, double surplus, int from, int to) {}

    private static final String[] DAYS = { "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag" };

    private ChargeForecast() {}

    /** Liefert null, wenn für morgen keine vollständigen Wetterdaten vorliegen. */
    static Tip tip(JSONObject model, JSONObject weather, double thresholdKwh, Instant now, ZoneId zone) throws JSONException {
        LocalDate tomorrow = now.atZone(zone).toLocalDate().plusDays(1);
        List<Day> days = days(model, weather, tomorrow, zone);
        if (days.isEmpty() || !days.get(0).date.equals(tomorrow)) return null;
        double threshold = thresholdKwh * 1000;
        Day next = days.get(0);
        if (next.surplus >= threshold) {
            return new Tip("Morgen lohnt sich das Laden",
                "Etwa " + kwh(next.surplus) + " Überschuss erwartet, am besten " + next.from + "–" + next.to + " Uhr.");
        }
        for (Day day : days.subList(1, Math.min(4, days.size()))) {
            if (day.surplus >= threshold) {
                return new Tip("Auto besser noch nicht laden", "Morgen nur etwa " + kwh(next.surplus) + " Überschuss. Besser am "
                    + DAYS[day.date.getDayOfWeek().getValue() - 1] + ": etwa " + kwh(day.surplus) + ".");
            }
        }
        return new Tip("Warten lohnt sich nicht",
            "Morgen etwa " + kwh(next.surplus) + " Überschuss, und auch die Tage danach reichen nicht für eine Solarladung.");
    }

    private static String kwh(double wh) {
        return Math.round(wh / 1000) + " kWh";
    }

    private static List<Day> days(JSONObject model, JSONObject weather, LocalDate first, ZoneId zone) throws JSONException {
        JSONObject hourly = weather.getJSONObject("hourly");
        JSONArray time = hourly.getJSONArray("time");
        JSONArray direct = hourly.getJSONArray("direct_radiation");
        JSONArray diffuse = hourly.getJSONArray("diffuse_radiation");
        // Je Stunde: lokale Stunde und Überschuss vor der Batterie
        TreeMap<LocalDate, List<double[]>> byDay = new TreeMap<>();
        for (int i = 0; i < time.length(); i++) {
            if (direct.isNull(i) || diffuse.isNull(i)) continue;
            Instant start = Instant.ofEpochSecond(time.getLong(i) - 3600);
            ZonedDateTime local = start.atZone(zone);
            if (local.toLocalDate().isBefore(first)) continue;
            int utc = start.atZone(ZoneOffset.UTC).getHour();
            double pv = Math.min(model.getDouble("maxPv"), model.getJSONArray("direct").getDouble(utc) * direct.getDouble(i)
                + model.getJSONArray("diffuse").getDouble(utc) * diffuse.getDouble(i));
            boolean weekend = local.getDayOfWeek() == DayOfWeek.SATURDAY || local.getDayOfWeek() == DayOfWeek.SUNDAY;
            double load = model.getJSONArray("load").getJSONArray(weekend ? 1 : 0).getDouble(local.getHour());
            byDay.computeIfAbsent(local.toLocalDate(), d -> new ArrayList<>()).add(new double[] { local.getHour(), pv - load });
        }
        double capacity = model.getDouble("capacity");
        List<Day> days = new ArrayList<>();
        for (var entry : byDay.entrySet()) {
            List<double[]> hours = entry.getValue();
            if (hours.size() < 20) continue;
            double stored = capacity * 0.2, surplus = 0, peak = 0;
            double[] spare = new double[hours.size()];
            for (int i = 0; i < spare.length; i++) {
                double net = hours.get(i)[1];
                double charge = Math.min(Math.max(0, net), capacity - stored);
                stored = Math.max(capacity * 0.1, stored + (net > 0 ? charge : net));
                spare[i] = Math.max(0, net - charge);
                surplus += spare[i];
                peak = Math.max(peak, spare[i]);
            }
            int from = 0, to = 0;
            for (int i = 0; i < spare.length; i++) {
                if (peak <= 0 || spare[i] < peak * 0.3) continue;
                if (to == 0) from = (int) hours.get(i)[0];
                to = (int) hours.get(i)[0] + 1;
            }
            days.add(new Day(entry.getKey(), surplus, from, to));
        }
        return days;
    }
}
