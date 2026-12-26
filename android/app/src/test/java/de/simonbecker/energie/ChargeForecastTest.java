package de.simonbecker.energie;

import static org.junit.Assert.assertEquals;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.ZoneId;
import org.json.JSONObject;
import org.junit.Test;

/** Die Benachrichtigung muss dasselbe sagen wie die App; die Vergleichsdatei erzeugt test/forecast.test.js. */
public class ChargeForecastTest {

    @Test
    public void sameResultAsApp() throws Exception {
        JSONObject data;
        try (var in = getClass().getResourceAsStream("/forecast.json")) {
            data = new JSONObject(new String(in.readAllBytes(), StandardCharsets.UTF_8));
        }
        var cases = data.getJSONArray("cases");
        assertEquals(3, cases.length());
        for (int i = 0; i < cases.length(); i++) {
            JSONObject c = cases.getJSONObject(i);
            var tip = ChargeForecast.tip(data.getJSONObject("model"), data.getJSONObject("weather"), c.getDouble("threshold"),
                Instant.ofEpochMilli(c.getLong("now")), ZoneId.of("Europe/Berlin"));
            assertEquals(c.getString("title"), tip.title());
            assertEquals(c.getString("text"), tip.text());
        }
    }
}
