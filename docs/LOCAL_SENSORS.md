# Local sensors

Open **Sensors & thermostat setup** in **My weather log**. Apply the local archive database migration and enable the local archive first. Run Regardless on a computer on the same trusted network as your devices. The setup pages never discover or scan networks, issue thermostat commands, or send the data to a weather provider. A browser visiting a cloud-hosted server does not give that server access to the LAN.

## Daikin / Skyport Home

On a compatible thermostat, open **Settings → Wi-Fi → Local API** and turn it on. Use the thermostat's LAN IPv4 address; look for it in the thermostat network settings or your router's device list. Use the advertised port (normally **8081**; use **80** only if that's where yours serves its Local API). Test the connection to preview room temperature, available humidity, and the system state. **Connect** records a first reading; **Read now** appends another. Only the documented read calls `GET /` and `GET /query/info` are used. No Skyport credentials are needed.

[Daikin’s documentation](https://dwt-front-prod.daikincomfort.com/dakin-one-local-api) covers One+ and One Touch models and specified Amana models. The One Lite and Goodman models are not supported by this local API version. Don't forward the device's port to the Internet.

## Home Assistant

Find the numeric entity ID in Home Assistant (for example, `sensor.living_room_temperature`) and create a long-lived access token in the profile's Security section. Use a dedicated non-admin user account when practical. The adapter uses only [Home Assistant's REST state endpoint](https://developers.home-assistant.io/docs/api/), and never sends a token to a different origin.

Set variables in the **Regardless server's environment**, not the browser:

- `REGARDLESS_HA_ORIGIN=http://192.168.1.10:8123` (use your explicit private IP and port; no trailing slash).
- `REGARDLESS_HA_TOKEN` with the token value. Do not put it in the repository or send it in chat.

Restart the server, then use matching connection details in the setup page. HTTP sends the token unencrypted over the local link; use a trusted private network or HTTPS with a certificate trusted for the configured address. Test previews a value, its unit and its report time before you connect. Unknown/unavailable states do not become zero.

To collect from saved thermostats and HA sensors, run `npm run sensors:collect` on the LAN host. You can put that command on your own scheduler. Nothing is scheduled by default; reading and browsing the UI never start a poller.

## Other sensors

Export a UTF-8 JSON file with a stable source ID, the indoor/outdoor placement and up to 250 readings. Upload through **Other sensors**. For example:

```json
{
  "sourceId": "patio",
  "label": "Patio thermometer",
  "placement": "outdoor",
  "readings": [
    { "observedAt": "2026-12-16T20:00:00Z", "temperatureC": 4.2, "humidityPct": 67 }
  ]
}
```

Available metrics: `temperatureC`, `humidityPct`, `pressureHpa`, `precipitationMm`, `windSpeedKmh`, `soilMoisturePct`, `co2Ppm`, and `pm25UgM3`. Include at least one per reading. Unchanged reimports are deduplicated; conflicting same-time readings are rejected instead of rewriting history. Device histories are separate from personal entries and station measurements.
