package de.simonbecker.energie;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

import java.io.IOException;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.TreeMap;
import org.json.JSONObject;
import org.junit.Assume;
import org.junit.Test;

public class PlantMonitorTest {

    private static final LocalDate TODAY = LocalDate.of(2026, 3, 4);

    @Test
    public void periods() {
        var week = PlantMonitor.lastWeek(TODAY);
        assertEquals(LocalDate.of(2026, 2, 23), week.from());
        assertEquals(LocalDate.of(2026, 3, 1), week.to());
        assertEquals("Wochenbericht 23. Februar – 1. März", week.title());
        var month = PlantMonitor.lastMonth(TODAY);
        assertEquals(LocalDate.of(2026, 2, 28), month.to());
        assertEquals(LocalDate.of(2026, 1, 1), month.beforeFrom());
        assertEquals("Monatsbericht Februar 2026", month.title());
    }

    @Test
    public void report() throws Exception {
        var now = new PlantMonitor.Energy(62000, 100000, 40000, 5000);
        var before = new PlantMonitor.Energy(50000, 103000, 0, 0);
        var week = PlantMonitor.lastWeek(TODAY);
        assertEquals("Erzeugt 62 kWh (+24 %), verbraucht 100 kWh (−3 %). Autarkie 60 %, gespart 18,40 €. Prozentwerte im Vergleich zur Vorwoche.",
            PlantMonitor.report(week, now, before, new JSONObject("{\"buy\":30,\"sell\":8}")).text());
        assertEquals("Erzeugt 62 kWh, verbraucht 100 kWh. Autarkie 60 %.", PlantMonitor.report(week, now, null, null).text());
    }

    @Test
    public void unusualNight() {
        assertNull(PlantMonitor.unusual(nights(5, 200, 500), TODAY.plusDays(1)));
        assertNull("zu wenig Nächte", PlantMonitor.unusual(nights(4, 200, 500), TODAY));
        assertNull("kleiner Anstieg", PlantMonitor.unusual(nights(10, 100, 180), TODAY));
        assertNull("prozentual gering", PlantMonitor.unusual(nights(10, 600, 750), TODAY));
        assertEquals("Letzte Nacht lief das Haus nie unter 500 W, üblich sind etwa 200 W. Ist noch ein Gerät an?",
            PlantMonitor.unusual(nights(10, 200, 500), TODAY).text());
    }

    private static TreeMap<LocalDate, Double> nights(int count, double usual, double last) {
        var nights = new TreeMap<LocalDate, Double>();
        for (int i = 1; i <= count; i++) nights.put(TODAY.minusDays(i), usual);
        nights.put(TODAY, last);
        return nights;
    }

    /** Gegen `node tools/fake-fems.mjs 18099 stoerung`; nur mit gesetztem FEMS_TEST_PORT. */
    @Test
    public void againstFakeFems() throws Exception {
        String port = System.getenv("FEMS_TEST_PORT");
        Assume.assumeTrue(port != null);
        String host = "127.0.0.1:" + port;
        ZoneId zone = ZoneId.systemDefault();
        LocalDate today = LocalDate.now();
        try (var fems = FemsSession.open(host, "user")) {
            assertEquals(PlantMonitor.FAULT, PlantMonitor.state(fems));
            assertEquals("Betroffen: Batterie-Wechselrichter. Einzelheiten stehen in der App.", PlantMonitor.fault(fems, 3).text());
            var week = PlantMonitor.lastWeek(today);
            var energy = PlantMonitor.energy(fems, week.from(), week.to(), zone);
            assertTrue(energy.toString(), energy.pv() > 0 && energy.load() > 50000 && energy.load() < 300000);
            var nights = PlantMonitor.nights(fems, today, zone);
            assertNotNull(nights.get(today.minusDays(1)));
            assertTrue(nights.toString(), nights.size() >= PlantMonitor.NIGHTS && nights.values().stream().allMatch(v -> v > 200 && v < 500));
            assertNull(PlantMonitor.unusual(nights, today));
        }
        assertThrows(FemsSession.AuthException.class, () -> FemsSession.open(host, "falsch"));
        assertThrows(IOException.class, () -> FemsSession.open("127.0.0.1:1", "user"));
    }
}
