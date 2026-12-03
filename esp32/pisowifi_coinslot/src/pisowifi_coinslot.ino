#include <WiFi.h>
#include <HTTPClient.h>
#include <Preferences.h>
#include "config.h"

// Declared up here, before the prototypes the .ino preprocessor generates.
// Outcome of one credit attempt. Only NO_ANSWER is retried: the router
// replying with an error (claim expired, coinslot disabled...) is final.
enum CreditResult { CREDIT_OK, CREDIT_REJECTED, CREDIT_NO_ANSWER };

// Runtime config, loaded from NVS (namespace "pwcfg") and falling back to
// the compile-time defaults in config.h. This lets the ChromeFi Flasher
// provision router/pin settings per device over serial without needing to
// recompile/reflash firmware for every unit - different board revisions
// can wire the ESP32's coin/relay lines to different GPIOs without a
// firmware change. WiFi credentials are NOT part of this: every unit
// joins the same network, so WIFI_SSID/WIFI_PASSWORD in config.h are set
// once for the whole batch at build time instead of being provisioned
// per device.
Preferences prefs;
String cfgHost, cfgSecret;
uint16_t cfgPort;
int cfgCoinPin, cfgRelayPin;

volatile uint32_t pulseCount = 0;
volatile uint32_t lastPulseMs = 0;
volatile uint32_t pulseStartUs = 0;   // when the line went LOW (0 = not in a pulse)
volatile uint32_t ignorePulsesUntilMs = 0;
portMUX_TYPE muxPulse = portMUX_INITIALIZER_UNLOCKED;

String serialLineBuf;
uint32_t lastWifiAttemptMs = 0;
uint32_t lastSerialRxMs = 0; // last byte from the Flasher (or a person) on USB serial

// Self-recovery. The router can't reach this unit while it's off the WiFi
// (and never connects to it anyway), so getting back online after the
// router reboots - a firmware update, a power cut - is this unit's job.
// lastRouterReplyMs is the last time the router answered anything at all
// (even "bad secret": the link works, and restarting won't fix a secret).
uint32_t lastRouterReplyMs = 0;
// Driver-level reset of the WiFi stack after this many failed joins in a
// row: right after the router reboots, the ESP32 driver can get stuck
// failing every join (the router logs "did not acknowledge authentication
// response") until its WiFi is fully restarted.
const uint8_t WIFI_RESET_AFTER_FAILED_JOINS = 3;
uint8_t failedJoins = 0;
// Last resort: restart the whole ESP32 when the router hasn't answered
// for this long. A router update reboot takes ~3 minutes, so this only
// fires when the unit is genuinely stuck - and repeats harmlessly (every
// few minutes) while the router is really off.
const uint32_t RESTART_AFTER_NO_ROUTER_MS = 4UL * 60UL * 1000UL;
// Never restart while someone is talking to it over USB serial (Flasher
// provisioning, a technician reading the log).
const uint32_t SERIAL_QUIET_BEFORE_RESTART_MS = 5UL * 60UL * 1000UL;

// Relay/coinslot power gating: the coin acceptor has no power at all
// unless the router says so (relayEnergized mirrors the router's own
// relay_active state, refreshed every poll - see pollEsp32State). The
// router turns this on when a customer taps "Insert Coins" on the portal,
// and keeps extending it on each accepted coin; there is no local timer
// or button on this board, so the ESP32 never decides this on its own.
bool relayEnergized = false;

// Runs on both edges. A pulse is counted on its rising edge, and only if
// the line was LOW for a plausible pulse length (PULSE_MIN_MS..PULSE_MAX_MS
// in config.h) - noise spikes and contact bounce are far shorter and are
// dropped, so they can no longer add phantom pesos. Bounce inside a real
// pulse just restarts the measurement, which still ends well above the
// minimum.
void IRAM_ATTR onCoinPulse() {
  uint32_t nowUs = micros();
  portENTER_CRITICAL_ISR(&muxPulse);
  if (digitalRead(cfgCoinPin) == LOW) {
    pulseStartUs = nowUs ? nowUs : 1;
  } else if (pulseStartUs) {
    uint32_t widthUs = nowUs - pulseStartUs;
    pulseStartUs = 0;
    uint32_t nowMs = millis();
    if (widthUs >= PULSE_MIN_MS * 1000UL && widthUs <= PULSE_MAX_MS * 1000UL &&
        (int32_t)(nowMs - ignorePulsesUntilMs) >= 0) {
      pulseCount++;
      lastPulseMs = nowMs;
    }
  }
  portEXIT_CRITICAL_ISR(&muxPulse);
}

void setRelay(bool energize) {
  if (energize == relayEnergized) return;
  relayEnergized = energize;
  if (energize) {
    // The acceptor is about to power up: skip its start-up glitch.
    portENTER_CRITICAL(&muxPulse);
    ignorePulsesUntilMs = millis() + POWER_UP_IGNORE_MS;
    pulseStartUs = 0;
    portEXIT_CRITICAL(&muxPulse);
  }
  digitalWrite(cfgRelayPin, energize ? RELAY_ACTIVE_LEVEL : RELAY_INACTIVE_LEVEL);
  Serial.println(energize ? "relay: ON (coinslot powered)" : "relay: OFF (coinslot unpowered)");
}

void loadConfig() {
  prefs.begin("pwcfg", true);
  cfgHost = prefs.getString("host", ROUTER_API_HOST);
  cfgPort = (uint16_t)prefs.getUInt("port", ROUTER_API_PORT);
  cfgSecret = prefs.getString("secret", SHARED_SECRET);
  cfgCoinPin = (int)prefs.getInt("coin_pin", COIN_PIN);
  cfgRelayPin = (int)prefs.getInt("relay_pin", RELAY_PIN);
  prefs.end();
}

// The router's LAN IP before it could move (see config.h's ROUTER_API_HOST
// comment). Units provisioned by older Flasher builds have exactly this
// stored in NVS, which survives a firmware reflash (the Flasher doesn't
// erase NVS), so it gets the same treatment as "auto". Otherwise those
// units would stay pinned to 10.0.0.1 after the router relocates.
#define LEGACY_ROUTER_HOST "10.0.0.1"

bool hostIsAuto() {
  return cfgHost.length() == 0 || cfgHost.equalsIgnoreCase("auto") || cfgHost == LEGACY_ROUTER_HOST;
}

// Where esp32-poll/credit requests go right now: our DHCP gateway (always
// the router, since this unit only ever joins the router's own hidden
// link network) unless a literal host was provisioned on purpose.
String routerHost() {
  if (!hostIsAuto()) return cfgHost;
  IPAddress gw = WiFi.gatewayIP();
  if (gw == IPAddress(0, 0, 0, 0)) return String(LEGACY_ROUTER_HOST);
  return gw.toString();
}

bool isValidGpio(int pin) {
  return pin >= 0 && pin <= 39;
}

// Pulls an integer value out of a flat, single-level JSON object for a
// known key, e.g. extractJsonInt(body, "coin_pin") on {"coin_pin":15,...}.
// No library needed since we control both the key names and the exact
// (no-space-after-colon) format the router's cgi scripts print.
int extractJsonInt(const String& json, const char* key) {
  String needle = String("\"") + key + "\":";
  int idx = json.indexOf(needle);
  if (idx < 0) return -1;
  idx += needle.length();
  int end = idx;
  while (end < (int)json.length() && isDigit(json[(unsigned int)end])) end++;
  if (end == idx) return -1;
  return json.substring(idx, end).toInt();
}

// line format: CFG:<host>|<port>|<secret>|<coin_pin>|<relay_pin>
bool applyConfigLine(const String& line, String& err) {
  String body = line.substring(4); // strip "CFG:"
  int parts[4];
  int start = 0;
  for (int i = 0; i < 4; i++) {
    int idx = body.indexOf('|', start);
    if (idx < 0) {
      err = "malformed config line (expected 5 fields)";
      return false;
    }
    parts[i] = idx;
    start = idx + 1;
  }

  String host = body.substring(0, parts[0]);
  String portStr = body.substring(parts[0] + 1, parts[1]);
  String secret = body.substring(parts[1] + 1, parts[2]);
  String coinPinStr = body.substring(parts[2] + 1, parts[3]);
  String relayPinStr = body.substring(parts[3] + 1);

  if (host.length() == 0) {
    err = "host must not be empty";
    return false;
  }
  if (secret.length() == 0) {
    // A blank secret here would silently overwrite a working one in NVS -
    // prefs.getString() only falls back to the compiled default when the
    // key is entirely absent, not when it's present but empty, so this
    // would brick router communication (every credit/poll call gets
    // rejected as "bad secret") until re-provisioned correctly.
    err = "secret must not be empty";
    return false;
  }
  if (secret.length() < 16) {
    // Matches the router's secret_is_weak(): older Flasher builds sent
    // this unit's own MAC (12 hex chars) as the secret, which anyone on
    // the WiFi can read and use to forge coin credits. Refuse it so an
    // outdated Flasher fails loudly instead of provisioning a weak secret.
    err = "secret too short (need 16+ chars) - update the ChromeFi Flasher";
    return false;
  }

  int coinPin = coinPinStr.toInt();
  int relayPin = relayPinStr.toInt();
  if (!isValidGpio(coinPin) || !isValidGpio(relayPin)) {
    err = "pin numbers must be 0-39";
    return false;
  }

  prefs.begin("pwcfg", false);
  prefs.putString("host", host);
  prefs.putUInt("port", (uint32_t)portStr.toInt());
  prefs.putString("secret", secret);
  prefs.putInt("coin_pin", coinPin);
  prefs.putInt("relay_pin", relayPin);
  prefs.end();
  return true;
}

void handleSerialLine(const String& line) {
  if (line == "CFG_GET") {
    Serial.printf("CFG_CUR:%s|%u|coin=%d|relay=%d\n", cfgHost.c_str(), cfgPort, cfgCoinPin, cfgRelayPin);
    return;
  }
  if (line.startsWith("CFG:")) {
    String err;
    if (applyConfigLine(line, err)) {
      Serial.println("CFG_OK");
      // Printed here (not just once at boot) so the Flasher - already
      // reading the serial port for this exact response - reliably
      // captures it, instead of racing the port-open against whatever
      // the device printed during the boot it can't have been listening
      // for yet.
      Serial.print("MAC:");
      Serial.println(WiFi.macAddress());
      delay(200);
      ESP.restart();
    } else {
      Serial.printf("CFG_ERR:%s\n", err.c_str());
    }
    return;
  }
}

void pollSerialConfig() {
  while (Serial.available()) {
    lastSerialRxMs = millis();
    char c = (char)Serial.read();
    if (c == '\n') {
      serialLineBuf.trim();
      if (serialLineBuf.length() > 0) handleSerialLine(serialLineBuf);
      serialLineBuf = "";
    } else if (c != '\r') {
      serialLineBuf += c;
      if (serialLineBuf.length() > 512) serialLineBuf = ""; // guard against garbage
    }
  }
}

// Non-blocking, rate-limited connect attempt so a device with bad/placeholder
// credentials never hangs forever and can still be re-provisioned over serial.
void maintainWiFi() {
  if (WiFi.status() == WL_CONNECTED) return;
  uint32_t t = millis();
  if (t - lastWifiAttemptMs < 10000) return;
  lastWifiAttemptMs = t;

  if (failedJoins >= WIFI_RESET_AFTER_FAILED_JOINS) {
    // Full WiFi restart, not just another begin(): clears whatever state
    // the driver got stuck in while the router was away.
    Serial.println("WiFi: resetting the WiFi radio after repeated failed joins");
    WiFi.disconnect(true);
    WiFi.mode(WIFI_OFF);
    delay(500);
    failedJoins = 0;
  }

  Serial.println("WiFi: connecting...");
  WiFi.mode(WIFI_STA);
  // Power save off: in modem-sleep the radio can miss the router's join
  // replies (and the 2 s polls keep it awake anyway). Mains-powered.
  WiFi.setSleep(false);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);

  uint32_t start = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - start < 8000) {
    delay(200);
    pollSerialConfig();
  }

  if (WiFi.status() == WL_CONNECTED) {
    failedJoins = 0;
    Serial.print("WiFi: connected, IP ");
    Serial.println(WiFi.localIP());
  } else {
    failedJoins++;
    // Stop this attempt before the next one: begin() on top of a join
    // still in progress is what wedges the driver.
    WiFi.disconnect();
    Serial.println("WiFi: connect attempt failed, will retry");
  }
}

// Restarts the ESP32 when the router has been unreachable for too long
// (see RESTART_AFTER_NO_ROUTER_MS), unless coins are still being counted
// or delivered - those would be lost - or the serial port is in use.
void restartIfCutOff(bool creditPending, uint32_t pulsesWaiting) {
  uint32_t now = millis();
  if (now - lastRouterReplyMs < RESTART_AFTER_NO_ROUTER_MS) return;
  if (creditPending || pulsesWaiting > 0) return;
  if (lastSerialRxMs != 0 && now - lastSerialRxMs < SERIAL_QUIET_BEFORE_RESTART_MS) return;
  Serial.printf("router unreachable for %us - restarting to recover\n",
                (unsigned)((now - lastRouterReplyMs) / 1000));
  delay(200);
  ESP.restart();
}

uint32_t lastPollMs = 0;
const uint32_t POLL_INTERVAL_MS = 2000;

// Consecutive polls that never got an HTTP response at all (connect
// failure/timeout, not a "bad secret" reply, which is still a 200). Hitting
// the limit means we're associated but can't reach the router, usually
// because it moved its LAN to another subnet and our lease is from the old
// one. Dropping WiFi makes maintainWiFi() rejoin and take a fresh lease
// (and so a fresh gateway) instead of retrying a dead address forever.
uint8_t pollFailures = 0;
const uint8_t MAX_POLL_FAILURES = 5;

void notePollTransportFailure() {
  if (++pollFailures < MAX_POLL_FAILURES) return;
  pollFailures = 0;
  Serial.println("esp32-poll: router unreachable - reconnecting WiFi for a fresh DHCP lease");
  WiFi.disconnect();
  lastWifiAttemptMs = 0; // let maintainWiFi() retry right away
}

// The one channel the router has to talk back to this device (it never
// accepts inbound connections): coin/relay pin assignments from the
// Coinslot admin page (rare - restarts to apply if they actually
// changed), and whether the relay should be energized right now (set by
// the portal's "Insert Coins" tap, mirrored here every poll).
void pollEsp32State() {
  if (WiFi.status() != WL_CONNECTED) return;
  uint32_t now = millis();
  if (now - lastPollMs < POLL_INTERVAL_MS) return;
  lastPollMs = now;

  HTTPClient http;
  String url = String("http://") + routerHost() + ":" + cfgPort + "/cgi-bin/esp32-poll?secret=" + cfgSecret;
  http.begin(url);
  http.setConnectTimeout(3000);
  int code = http.GET();
  if (code <= 0) {
    http.end();
    notePollTransportFailure();
    return;
  }
  pollFailures = 0;
  lastRouterReplyMs = millis();
  if (code != 200) {
    http.end();
    return;
  }
  String resp = http.getString();
  http.end();

  int relayActive = extractJsonInt(resp, "relay_active");
  if (relayActive >= 0) setRelay(relayActive != 0);

  int coinPin = extractJsonInt(resp, "coin_pin");
  int relayPin = extractJsonInt(resp, "relay_pin");
  if (coinPin < 0 || relayPin < 0) return; // couldn't parse, nothing more to do
  if (!isValidGpio(coinPin) || !isValidGpio(relayPin)) return;
  if (coinPin == cfgCoinPin && relayPin == cfgRelayPin) return; // no pin change

  Serial.printf("esp32-poll: dashboard changed pins to coin=%d relay=%d - applying\n", coinPin, relayPin);
  prefs.begin("pwcfg", false);
  prefs.putInt("coin_pin", coinPin);
  prefs.putInt("relay_pin", relayPin);
  prefs.end();
  delay(200);
  ESP.restart();
}

CreditResult sendCredit(uint32_t pesos, const String &seq) {
  if (WiFi.status() != WL_CONNECTED) return CREDIT_NO_ANSWER;

  HTTPClient http;
  String url = String("http://") + routerHost() + ":" + cfgPort +
                "/cgi-bin/credit?amount=" + pesos + "&secret=" + cfgSecret + "&seq=" + seq;

  http.begin(url);
  http.setConnectTimeout(2000);
  http.setTimeout(4000);
  int code = http.GET();
  String resp = code > 0 ? http.getString() : String();
  http.end();

  Serial.printf("credit amount=%u seq=%s -> HTTP %d: %s\n", pesos, seq.c_str(), code, resp.c_str());
  if (code != 200) return CREDIT_NO_ANSWER;
  lastRouterReplyMs = millis();
  return resp.indexOf("\"status\":\"ok\"") >= 0 ? CREDIT_OK : CREDIT_REJECTED;
}

// The coin batch being delivered to the router. Kept until the router
// answers (or CREDIT_RETRY_WINDOW_MS passes), retried with the SAME seq so
// a reply lost on the WiFi can never credit the coins twice. Coins that
// arrive meanwhile keep counting in pulseCount and go out as the next batch.
struct PendingCredit {
  bool active = false;
  uint32_t pesos = 0;
  String seq;
  uint32_t firstTryMs = 0;
  uint32_t nextTryMs = 0;
  uint8_t tries = 0;
} pendingCredit;
uint32_t creditSeqBoot = 0; // random per boot, so ids never repeat across restarts
uint32_t creditSeqCounter = 0;

void serviceCredit() {
  if (!pendingCredit.active) return;
  uint32_t now = millis();
  if ((int32_t)(now - pendingCredit.nextTryMs) < 0) return;

  CreditResult r = sendCredit(pendingCredit.pesos, pendingCredit.seq);
  pendingCredit.tries++;
  if (r != CREDIT_NO_ANSWER) {
    if (r == CREDIT_REJECTED) Serial.printf("credit %s rejected by router - not retrying\n", pendingCredit.seq.c_str());
    pendingCredit.active = false;
    return;
  }
  if (millis() - pendingCredit.firstTryMs > CREDIT_RETRY_WINDOW_MS) {
    Serial.printf("credit %s: no answer for %us - giving up on %u peso(s)\n", pendingCredit.seq.c_str(),
                  (unsigned)(CREDIT_RETRY_WINDOW_MS / 1000), pendingCredit.pesos);
    pendingCredit.active = false;
    return;
  }
  // Quick first retries (a single dropped packet), then back off.
  pendingCredit.nextTryMs = millis() + (pendingCredit.tries < 3 ? 300 : 1500);
}

void setup() {
  Serial.begin(115200);
  delay(300);
  loadConfig();
  // This sketch manages reconnecting itself (maintainWiFi); the driver's
  // own auto-reconnect would race it. Nothing to save to flash either.
  WiFi.persistent(false);
  WiFi.setAutoReconnect(false);

  // Needed before WiFi.macAddress() returns the real station MAC, and
  // before any WiFi.begin() call later - set once, up front. Right after
  // WiFi.mode(), the driver can still report a placeholder all-zero MAC
  // for a few milliseconds (seen in practice right after a brownout
  // reset) - the Flasher derives this unit's shared secret from whatever
  // MAC: line it sees first, so printing a zero MAC here would silently
  // provision every such device with the same degenerate, guessable
  // secret instead of one unique to it. A real station MAC is never
  // all-zero, so poll briefly for one before printing it.
  WiFi.mode(WIFI_STA);
  String mac = WiFi.macAddress();
  uint32_t macDeadline = millis() + 1000;
  while (mac == "00:00:00:00:00:00" && millis() < macDeadline) {
    delay(10);
    mac = WiFi.macAddress();
  }
  Serial.print("MAC:");
  Serial.println(mac);

  pinMode(cfgCoinPin, INPUT_PULLUP);
  pinMode(cfgRelayPin, OUTPUT);
  digitalWrite(cfgRelayPin, RELAY_INACTIVE_LEVEL); // coinslot starts unpowered
  creditSeqBoot = esp_random();
  attachInterrupt(digitalPinToInterrupt(cfgCoinPin), onCoinPulse, CHANGE);

  Serial.println("READY");
  Serial.printf("CFG_CUR:%s|%u|coin=%d|relay=%d\n", cfgHost.c_str(), cfgPort, cfgCoinPin, cfgRelayPin);
}

void loop() {
  pollSerialConfig();
  maintainWiFi();
  pollEsp32State();

  uint32_t count, since;
  portENTER_CRITICAL(&muxPulse);
  count = pulseCount;
  since = millis() - lastPulseMs;
  portEXIT_CRITICAL(&muxPulse);

  // A finished coin train goes out as one batch - unless the previous
  // batch is still being delivered, in which case these pulses wait (still
  // counted) and become the next batch.
  if (count > 0 && since > PULSE_TIMEOUT_MS && !pendingCredit.active) {
    portENTER_CRITICAL(&muxPulse);
    uint32_t pesos = pulseCount;
    pulseCount = 0;
    portEXIT_CRITICAL(&muxPulse);

    if (!relayEnergized) {
      // Coinslot wasn't unlocked via the portal's "Insert Coins" tap - the
      // acceptor should be unpowered and unable to produce pulses at all,
      // but discard anything that arrives anyway rather than crediting it.
      Serial.printf("ignored %u pulse(s): coinslot not active\n", pesos);
    } else {
      pendingCredit.active = true;
      pendingCredit.pesos = pesos;
      pendingCredit.seq = String(creditSeqBoot, HEX) + "-" + String(++creditSeqCounter);
      pendingCredit.firstTryMs = millis();
      pendingCredit.nextTryMs = 0;
      pendingCredit.tries = 0;
      // No local relay-extend on success needed: the router's own
      // credit.cgi re-activates the relay window itself, and the next
      // poll (<=2s away) picks that up.
    }
  }
  serviceCredit();
  restartIfCutOff(pendingCredit.active, count);

  delay(5);
}
