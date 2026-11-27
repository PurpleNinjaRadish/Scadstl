package io.github.scad2stl;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Turns a Bambu status report into the list of filament slots the page shows:
 * [{index, label, type, color, remain, empty, external}], where index is the global tray
 * number the print command's ams_mapping and ams_change_filament use (AMS id * 4 + tray id).
 */
final class AmsReport {
    private AmsReport() {}

    static JSONArray slots(String report) throws JSONException {
        JSONObject print = new JSONObject(report).optJSONObject("print");
        JSONArray out = new JSONArray();
        if (print == null) return out;
        JSONObject ams = print.optJSONObject("ams");
        JSONArray units = ams == null ? null : ams.optJSONArray("ams");
        if (units != null) {
            for (int u = 0; u < units.length(); u++) {
                JSONObject unit = units.getJSONObject(u);
                int amsId = parseInt(unit.optString("id", String.valueOf(u)), u);
                JSONArray trays = unit.optJSONArray("tray");
                if (trays == null) continue;
                for (int t = 0; t < trays.length(); t++) {
                    JSONObject tray = trays.getJSONObject(t);
                    int trayId = parseInt(tray.optString("id", String.valueOf(t)), t);
                    String label = (units.length() > 1 ? String.valueOf((char) ('A' + amsId)) : "Slot ") + (trayId + 1);
                    out.put(slot(tray, amsId * 4 + trayId, label, false));
                }
            }
        }
        JSONObject external = print.optJSONObject("vt_tray");
        if (external != null) out.put(slot(external, 254, "External", true));
        return out;
    }

    private static JSONObject slot(JSONObject tray, int index, String label, boolean external) throws JSONException {
        String type = tray.optString("tray_type", "");
        JSONObject s = new JSONObject();
        s.put("index", index);
        s.put("label", label);
        s.put("type", type);
        s.put("color", tray.optString("tray_color", ""));
        s.put("remain", tray.optInt("remain", -1));
        s.put("empty", type.isEmpty());
        s.put("external", external);
        return s;
    }

    private static int parseInt(String s, int fallback) {
        try {
            return Integer.parseInt(s.trim());
        } catch (NumberFormatException e) {
            return fallback;
        }
    }
}
