<?php
/*
 * Health Coach on the NAS - the part that does what the Mac app used to do for the screen.
 *
 * The page in the browser never holds an API key and never talks to Garmin, Google, OpenAI or
 * Intervals.icu itself. It sends small requests here ({"op": "...", ...}); this file keeps the
 * keys, makes the call, and hands back data.
 *
 * Who can use it:  devices on the home network only (see config.php).
 * Where it calls:  personal.connectapi.garmin.com, generativelanguage.googleapis.com, api.openai.com,
 *                  intervals.icu, api.open-meteo.com, geocoding-api.open-meteo.com, api.postcodes.io,
 *                  api.rainviewer.com and its picture servers, server.arcgisonline.com (map tiles),
 *                  and the calendar addresses you add yourself. Nothing else.
 * What it keeps:   see lib.php. Everything is in the "data" folder next to this file.
 */

error_reporting(0);
ini_set('display_errors', '0');
set_time_limit(170);

require __DIR__ . '/config.php';
require __DIR__ . '/lib.php';
require __DIR__ . '/ical.php';
coach_tz();

// ---------------------------------------------------------------- who is asking

if (!visitor_is_home()) {
    json_out(403, array('__error' => 'Health Coach only answers devices on the home network.'));
}
if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    json_out(405, array('__error' => 'This address is used by the Health Coach page, not opened directly.'));
}
// Only the app's own page may ask: another website open in the same browser cannot send this header or pass these checks.
if (!isset($_SERVER['HTTP_X_COACH']) || $_SERVER['HTTP_X_COACH'] !== '1') {
    json_out(403, array('__error' => 'Request not recognised.'));
}
if (isset($_SERVER['HTTP_SEC_FETCH_SITE']) && !in_array($_SERVER['HTTP_SEC_FETCH_SITE'], array('same-origin', 'none'), true)) {
    json_out(403, array('__error' => 'Request not recognised.'));
}
if (!empty($_SERVER['HTTP_ORIGIN']) && !empty($_SERVER['HTTP_HOST'])) {
    $from = parse_url($_SERVER['HTTP_ORIGIN'], PHP_URL_HOST);
    $port = parse_url($_SERVER['HTTP_ORIGIN'], PHP_URL_PORT);
    if (strcasecmp($from . ($port ? ':' . $port : ''), $_SERVER['HTTP_HOST']) !== 0 && strcasecmp((string) $from, preg_replace('/:\d+$/', '', $_SERVER['HTTP_HOST'])) !== 0) {
        json_out(403, array('__error' => 'Request not recognised.'));
    }
}

$rawBody = file_get_contents('php://input', false, null, 0, 12000001);
if ($rawBody === false || strlen($rawBody) > 12000000) {
    json_out(413, array('__error' => 'Request too large.'));
}
$M = json_decode($rawBody, true);
if (!is_array($M) || !isset($M['op']) || !is_string($M['op'])) {
    json_out(400, array('__error' => 'Bad request'));
}
if (!data_ready()) {
    json_out(500, array('__error' => 'The NAS cannot write to the "data" folder next to the app. Check that the web server may write to the coach folder.'));
}

function arg($name, $default = '')
{
    global $M;
    return isset($M[$name]) && is_string($M[$name]) ? $M[$name] : $default;
}

// ---------------------------------------------------------------- Garmin Connect Personal API

function garmin_base()
{
    return dev_base('garmin', 'https://personal.connectapi.garmin.com');
}

function jwt_expiry($jwt)
{
    $parts = explode('.', $jwt);
    if (count($parts) === 3) {
        $j = json_decode((string) base64_decode(strtr($parts[1], '-_', '+/'), false), true);
        if (is_array($j) && isset($j['exp']) && is_numeric($j['exp'])) {
            return (float) $j['exp'];
        }
    }
    return time() + 23 * 3600;
}

function garmin_forget()
{
    state_set(array('garminToken' => null, 'garminExp' => null, 'garminFor' => null, 'garminPause' => null));
}

function garmin_note_limit($r)
{
    $wait = 15 * 60;
    if (isset($r['headers']['retry-after']) && is_numeric($r['headers']['retry-after'])) {
        $wait = min(max((int) $r['headers']['retry-after'], 60), 6 * 3600);
    }
    state_set(array('garminPause' => time() + $wait));
    log_line('garmin: rate limited, pausing for ' . $wait . ' s');
    return $wait;
}

/* Swaps the personal key for Garmin's 24-hour access token. Returns array(token or null, problem). */
function garmin_token($force = false)
{
    $key = key_get('garmin');
    if ($key === null) {
        return array(null, 'no_key');
    }
    $mark = substr(hash('sha256', $key), 0, 16);
    $tok = state_get('garminToken');
    if (!$force && is_string($tok) && state_get('garminFor') === $mark && (float) state_get('garminExp', 0) - time() > 3600) {
        return array($tok, '');
    }
    // One sign-in at a time: several pages asking together share the result.
    $lock = data_lock('garmin-token');
    $tok = state_get('garminToken');
    if (!$force && is_string($tok) && state_get('garminFor') === $mark && (float) state_get('garminExp', 0) - time() > 3600) {
        data_unlock($lock);
        return array($tok, '');
    }
    $r = http_send('POST', garmin_base() . '/personalapitoken-service/personal-api/personal-api-key/token', array('Authorization' => 'ApiKey ' . $key, 'Accept' => '*/*'), '');
    $out = array(null, 'http_' . $r['status']);
    if ($r['status'] === 0) {
        $out = array(null, 'network');
    } elseif ($r['status'] === 401 || $r['status'] === 403) {
        $out = array(null, 'rejected');
    } elseif ($r['status'] === 429) {
        garmin_note_limit($r);
        $out = array(null, 'rate_limited');
    } else {
        $t = trim($r['body']);
        if ($r['status'] === 200 && count(explode('.', $t)) === 3 && strpos($t, ' ') === false) {
            state_set(array('garminToken' => $t, 'garminExp' => jwt_expiry($t), 'garminFor' => $mark));
            $out = array($t, '');
        } else {
            log_line('garmin token: unexpected reply, status ' . $r['status']);
        }
    }
    data_unlock($lock);
    return $out;
}

/* GET one Personal API page. Reply: ok/status/json (as text), or error = no_key | rejected | rate_limited | network | http_NNN. */
function garmin_get($path, $query)
{
    if (!preg_match('#^/[A-Za-z0-9._~/-]+$#', $path) || strpos($path, '..') !== false || strpos($path, '//') !== false) {
        return array('ok' => false, 'error' => 'bad_path');
    }
    $pause = (int) state_get('garminPause', 0);
    if ($pause > time()) {
        return array('ok' => false, 'error' => 'rate_limited', 'retryAfter' => $pause - time());
    }
    $url = garmin_base() . $path;
    if (is_array($query) && $query) {
        ksort($query);
        $url .= '?' . http_build_query($query, '', '&', PHP_QUERY_RFC3986);
    }
    for ($attempt = 0; $attempt < 2; $attempt++) {
        list($tok, $problem) = garmin_token($attempt === 1);
        if ($tok === null) {
            return array('ok' => false, 'error' => $problem);
        }
        $r = http_send('GET', $url, array('Authorization' => 'Bearer ' . $tok, 'Accept' => '*/*'));
        $s = $r['status'];
        if ($s === 401 && $attempt === 0) {
            continue;       // token ended early: get a new one once
        }
        if ($s === 0) {
            return array('ok' => false, 'error' => 'network');
        }
        if ($s === 401 || $s === 403) {
            return array('ok' => false, 'error' => $s === 401 ? 'rejected' : 'http_403', 'status' => $s);
        }
        if ($s === 429) {
            return array('ok' => false, 'error' => 'rate_limited', 'retryAfter' => garmin_note_limit($r));
        }
        if ($s === 204 || ($s === 200 && $r['body'] === '')) {
            return array('ok' => true, 'status' => $s, 'json' => 'null');
        }
        if ($s >= 200 && $s < 300) {
            if (strlen($r['body']) >= 8000000) {
                return array('ok' => false, 'error' => 'not_json', 'status' => $s);
            }
            json_decode($r['body']);
            if (json_last_error() !== JSON_ERROR_NONE) {
                return array('ok' => false, 'error' => 'not_json', 'status' => $s);
            }
            return array('ok' => true, 'status' => $s, 'json' => $r['body']);
        }
        return array('ok' => false, 'error' => 'http_' . $s, 'status' => $s);
    }
    return array('ok' => false, 'error' => 'rejected');
}

/* Used by the "Test" button: can we sign in, and does a simple page come back? */
function garmin_test()
{
    garmin_forget();
    list($tok, $problem) = garmin_token(true);
    if ($tok === null) {
        return array('ok' => false, 'error' => $problem);
    }
    $exp = (int) state_get('garminExp', 0);
    $r = garmin_get('/userprofile-service/userprofile/settings', array());
    if (!empty($r['ok'])) {
        return array('ok' => true, 'expires' => $exp);
    }
    $p = isset($r['error']) ? $r['error'] : 'unknown';
    // Garmin accepted the key (it issued a token); a missing profile page alone is not a key problem.
    if (strncmp($p, 'http_', 5) === 0 || $p === 'not_json') {
        return array('ok' => true, 'expires' => $exp, 'note' => $p);
    }
    return array('ok' => false, 'error' => $p);
}

// ---------------------------------------------------------------- Intervals.icu (the bridge that puts a planned workout on the watch)

function iv_base()
{
    return dev_base('intervals', 'https://intervals.icu');
}

function iv_headers($key, $json = false)
{
    $h = array(
        'Authorization' => 'Basic ' . base64_encode('API_KEY:' . $key),
        'Accept' => 'application/json',
        // Intervals.icu sits behind Cloudflare, which turns away unusual clients: look like a normal browser.
        'User-Agent' => 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) HealthCoach/' . COACH_VERSION,
    );
    if ($json) {
        $h['Content-Type'] = 'application/json';
    }
    return $h;
}

/* The exact message Intervals.icu gave, with the status code, plus a plain hint for the common cases. */
function iv_problem($r)
{
    if ($r['status'] === 0) {
        return 'Could not reach Intervals.icu (' . $r['error'] . '). Check the internet connection.';
    }
    $detail = '';
    $o = json_decode($r['body'], true);
    if (is_array($o)) {
        $e = isset($o['error']) && is_string($o['error']) ? $o['error'] : '';
        $m = isset($o['message']) && is_string($o['message']) ? $o['message'] : '';
        $detail = $e === '' ? $m : ($m === '' || $m === $e ? $e : $e . ': ' . $m);
    }
    if ($detail === '') {
        $t = strpos($r['body'], '<') !== false ? preg_replace('/<[^>]+>/', ' ', $r['body']) : $r['body'];
        $detail = substr(trim(preg_replace('/\s+/', ' ', $t)), 0, 300);
    }
    $text = 'Intervals.icu answered ' . $r['status'] . ($detail === '' ? '' : ': ' . $detail);
    if ($r['status'] === 401) {
        $text .= '. The API key was not accepted: copy it again from Intervals.icu, Settings, Developer Settings.';
    } elseif ($r['status'] === 403) {
        $text .= '. Access was refused for this key.';
    } elseif ($r['status'] === 429) {
        $text .= '. Too many requests: wait a few minutes and try again.';
    }
    return $text;
}

/* "Test Intervals.icu Connection": GET /api/v1/athlete/0 */
function iv_test()
{
    $key = key_get('intervals');
    if ($key === null) {
        return array('ok' => false, 'error' => 'no_key');
    }
    $r = http_send('GET', iv_base() . '/api/v1/athlete/0', iv_headers($key), null, 25);
    if ($r['status'] !== 200) {
        log_line('intervals test failed: status ' . $r['status']);
        return array('ok' => false, 'error' => iv_problem($r));
    }
    $out = array('ok' => true);
    $o = json_decode($r['body'], true);
    if (is_array($o)) {
        $n = isset($o['name']) && is_string($o['name']) ? $o['name'] : (isset($o['firstname']) && is_string($o['firstname']) ? $o['firstname'] : '');
        if ($n !== '') {
            $out['name'] = $n;
        }
        if (isset($o['id'])) {
            $out['athlete'] = (string) $o['id'];
        }
        // Is Intervals.icu set to pass planned workouts on to Garmin? (absent on some accounts: then unknown)
        if (isset($o['icu_garmin_upload_workouts']) && is_bool($o['icu_garmin_upload_workouts'])) {
            $out['garminUpload'] = $o['icu_garmin_upload_workouts'];
        }
        if (isset($o['icu_garmin_training']) && is_bool($o['icu_garmin_training'])) {
            $out['garminLinked'] = $o['icu_garmin_training'];
        }
    }
    return $out;
}

/* Sends one planned workout. If this app already put the same workout (same external_id) on that day, that
   event is updated instead, so pressing the button twice never leaves two copies. */
function iv_push($payload, $knownId)
{
    $key = key_get('intervals');
    if ($key === null) {
        return array('ok' => false, 'error' => 'no_key');
    }
    $obj = json_decode($payload, true);
    if (!is_array($obj) || !isset($obj['external_id'], $obj['start_date_local']) || !is_string($obj['external_id']) || !is_string($obj['start_date_local']) || strlen($obj['start_date_local']) < 10) {
        return array('ok' => false, 'error' => 'The workout could not be prepared for sending.');
    }
    $day = substr($obj['start_date_local'], 0, 10);
    $events = iv_base() . '/api/v1/athlete/0/events';

    $existing = null;
    $r = http_send('GET', $events . '?newest=' . rawurlencode($day) . '&oldest=' . rawurlencode($day), iv_headers($key), null, 25);
    if ($r['status'] === 401 || $r['status'] === 403) {
        return array('ok' => false, 'status' => $r['status'], 'error' => iv_problem($r));
    }
    if ($r['status'] === 200) {
        $list = json_decode($r['body'], true);
        if (is_array($list)) {
            foreach ($list as $e) {
                if (!is_array($e) || !isset($e['id']) || !is_numeric($e['id'])) {
                    continue;
                }
                if (isset($e['external_id']) && $e['external_id'] === $obj['external_id']) {
                    $existing = (int) $e['id'];
                    break;
                }
                if ($knownId !== null && (int) $e['id'] === $knownId) {
                    $existing = (int) $e['id'];
                }
            }
        }
    }

    $updated = false;
    if ($existing !== null) {
        $r = http_send('PUT', $events . '/' . $existing, iv_headers($key, true), $payload, 30);
        $updated = $r['status'] >= 200 && $r['status'] < 300;
        if ($r['status'] === 404) {
            $r = http_send('POST', $events, iv_headers($key, true), $payload, 30);
        }
    } else {
        $r = http_send('POST', $events, iv_headers($key, true), $payload, 30);
    }
    if ($r['status'] < 200 || $r['status'] >= 300) {
        log_line('intervals push failed: status ' . $r['status']);
        return array('ok' => false, 'status' => $r['status'], 'error' => iv_problem($r));
    }
    $out = array('ok' => true, 'updated' => $updated);
    $e = json_decode($r['body'], true);
    if (is_array($e)) {
        if (isset($e['id']) && is_numeric($e['id'])) {
            $out['id'] = (int) $e['id'];
        }
        if (!empty($e['push_errors']) && is_array($e['push_errors'])) {
            $out['pushErrors'] = array_map(function ($x) { return is_scalar($x) ? (string) $x : json_encode($x); }, $e['push_errors']);
        }
        if (isset($e['moving_time']) && is_numeric($e['moving_time'])) {
            $out['movingTime'] = (int) $e['moving_time'];
        }
        if (isset($e['workout_doc']['steps']) && is_array($e['workout_doc']['steps'])) {
            $out['steps'] = count($e['workout_doc']['steps']);
        }
    }
    return $out;
}

/* Takes a workout this app sent off the Intervals.icu calendar again. */
function iv_remove($id)
{
    $key = key_get('intervals');
    if ($key === null) {
        return array('ok' => false, 'error' => 'no_key');
    }
    $r = http_send('DELETE', iv_base() . '/api/v1/athlete/0/events/' . (int) $id, iv_headers($key), null, 25);
    if (($r['status'] >= 200 && $r['status'] < 300) || $r['status'] === 404) {
        return array('ok' => true);
    }
    return array('ok' => false, 'status' => $r['status'], 'error' => iv_problem($r));
}

// ---------------------------------------------------------------- the AI coach (Gemini first, OpenAI as the alternative)

define('GEMINI_DEFAULT', 'gemini-flash-latest');      // Google's alias that always points at the current Flash model

function ai_error($r, $who)
{
    if ($r['status'] === 0) {
        return 'Could not reach ' . $who . '. Check the internet connection.';
    }
    $msg = '';
    $j = json_decode($r['body'], true);
    if (is_array($j) && isset($j['error']['message']) && is_string($j['error']['message'])) {
        $msg = $j['error']['message'];
    }
    if (strlen($msg) > 220) {
        $msg = substr($msg, 0, 220) . '…';
    }
    if ($r['status'] === 400 && stripos($msg, 'api key') !== false) {
        return $who . ' did not accept the API key. Check it was copied in full.';
    }
    $tail = $msg === '' ? '' : ' (' . $msg . ')';
    if ($r['status'] === 401 || $r['status'] === 403) {
        return $who . ' did not accept the API key.' . $tail;
    }
    if ($r['status'] === 429) {
        return $who . ' says the key is over its limit or has no credit.' . $tail;
    }
    return $who . ' answered with error ' . $r['status'] . '.' . $tail;
}

/* Every piece of text in a reply, skipping the model's private reasoning. Works for any of the reply layouts. */
function ai_collect($any, &$out, $depth = 0)
{
    if ($depth > 12 || !is_array($any)) {
        return;
    }
    $isList = array_keys($any) === range(0, count($any) - 1);
    if (!$isList) {
        if (isset($any['thought']) && $any['thought'] === true) {
            return;
        }
        if (isset($any['type']) && is_string($any['type']) && (strpos($any['type'], 'reasoning') !== false || strpos($any['type'], 'thought') !== false)) {
            return;
        }
        if (isset($any['text']) && is_string($any['text']) && $any['text'] !== '') {
            $out[] = $any['text'];
        }
    }
    foreach ($any as $k => $v) {
        if ($isList || ($k !== 'text' && $k !== 'usage' && $k !== 'usageMetadata')) {
            ai_collect($v, $out, $depth + 1);
        }
    }
}

function ai_reply_text($body)
{
    $d = json_decode($body, true);
    if (!is_array($d)) {
        return null;
    }
    $parts = array();
    // Prefer the documented places, then fall back to anything that looks like text.
    if (isset($d['candidates'])) {
        ai_collect($d['candidates'], $parts);
    } elseif (isset($d['output'])) {
        ai_collect($d['output'], $parts);
    } elseif (isset($d['choices']) && is_array($d['choices'])) {
        foreach ($d['choices'] as $ch) {
            if (isset($ch['message']['content']) && is_string($ch['message']['content'])) {
                $parts[] = $ch['message']['content'];
            }
        }
    }
    if (!$parts) {
        ai_collect($d, $parts);
    }
    $text = trim(implode("\n", $parts));
    return $text === '' ? null : $text;
}

function ai_has($name, $words)
{
    foreach ($words as $w) {
        if (strpos($name, $w) !== false) {
            return true;
        }
    }
    return false;
}

function ai_first_number($n)
{
    return preg_match('/\d+(\.\d+)?/', $n, $m) ? (float) $m[0] : null;
}

// ---- Gemini ----

function gemini_base()
{
    return dev_base('gemini', 'https://generativelanguage.googleapis.com');
}

function gemini_headers($key)
{
    return array('x-goog-api-key' => $key, 'Content-Type' => 'application/json');
}

/* Higher is better for this job: a current, stable Flash model. */
function gemini_rank($name)
{
    $n = strtolower($name);
    if ($n === GEMINI_DEFAULT) {
        return 10000;
    }
    $score = 0.0;
    if (strpos($n, 'flash') !== false) { $score += 1000; }
    if (strpos($n, 'lite') !== false) { $score -= 300; }
    if (strpos($n, 'preview') !== false || strpos($n, 'exp') !== false) { $score -= 200; }
    if (strpos($n, 'latest') !== false) { $score += 50; }
    $v = ai_first_number($n);
    if ($v !== null) { $score += min($v, 99) * 10; }
    return $score;
}

/* Returns array(models, error or null). */
function gemini_models($key)
{
    $r = http_send('GET', gemini_base() . '/v1beta/models?pageSize=1000', gemini_headers($key));
    $j = json_decode($r['body'], true);
    if ($r['status'] !== 200 || !is_array($j) || !isset($j['models']) || !is_array($j['models'])) {
        return array(array(), ai_error($r, 'Google Gemini'));
    }
    $skip = array('image', 'tts', 'live', 'audio', 'embedding', 'aqa', 'robotics', 'computer', 'veo', 'imagen', 'lyria', 'omni', 'banana', 'learnlm', 'customtools', 'guard');
    $out = array();
    foreach ($j['models'] as $m) {
        if (!isset($m['name']) || !is_string($m['name'])) {
            continue;
        }
        $name = str_replace('models/', '', $m['name']);
        $methods = isset($m['supportedGenerationMethods']) && is_array($m['supportedGenerationMethods']) ? $m['supportedGenerationMethods'] : array();
        if ($methods && !in_array('generateContent', $methods, true)) {
            continue;
        }
        $lower = strtolower($name);
        if (strncmp($lower, 'gemini', 6) !== 0 || ai_has($lower, $skip)) {
            continue;
        }
        $out[] = $name;
    }
    usort($out, function ($a, $b) { return gemini_rank($b) <=> gemini_rank($a); });
    return array($out, null);
}

function ask_gemini($key, $chosen, $system, $user)
{
    $tried = array();
    $candidates = array();
    if ($chosen !== 'auto' && $chosen !== '') {
        $candidates[] = $chosen;
    }
    $working = state_get('geminiWorking');
    if (is_string($working) && $working !== '') {
        $candidates[] = $working;
    }
    $candidates[] = GEMINI_DEFAULT;
    $last = null;
    $listed = false;
    for ($i = 0; $i < count($candidates) && count($tried) < 5; $i++) {
        $model = $candidates[$i];
        if (in_array($model, $tried, true) || !preg_match('/^[A-Za-z0-9._-]{1,80}$/', $model)) {
            continue;
        }
        $tried[] = $model;
        $body = json_encode(array('systemInstruction' => array('parts' => array(array('text' => $system))), 'contents' => array(array('role' => 'user', 'parts' => array(array('text' => $user))))));
        $r = http_send('POST', gemini_base() . '/v1beta/models/' . $model . ':generateContent', gemini_headers($key), $body, 110);
        $t = $r['status'] === 200 ? ai_reply_text($r['body']) : null;
        if ($t !== null) {
            if ($working !== $model) { state_set(array('geminiWorking' => $model)); }
            return array('ok' => true, 'text' => $t, 'provider' => 'gemini', 'model' => $model);
        }
        if (in_array($r['status'], array(404, 405, 410), true)) {
            // The older endpoint may have been retired for this model: try Google's newer one.
            $r2 = http_send('POST', gemini_base() . '/v1beta/interactions', gemini_headers($key), json_encode(array('model' => $model, 'input' => $user, 'system_instruction' => $system)), 110);
            $t2 = $r2['status'] === 200 ? ai_reply_text($r2['body']) : null;
            if ($t2 !== null) {
                if ($working !== $model) { state_set(array('geminiWorking' => $model)); }
                return array('ok' => true, 'text' => $t2, 'provider' => 'gemini', 'model' => $model);
            }
            if (!in_array($r2['status'], array(404, 400, 405), true)) {
                $r = $r2;
            }
        }
        $last = $r;
        if (in_array($r['status'], array(401, 403, 429, 0), true)) {
            break;          // not a model problem
        }
        if (!$listed) {     // model missing or refused: ask Google which models this key can use
            $listed = true;
            list($found) = gemini_models($key);
            $candidates = array_merge($candidates, array_slice($found, 0, 3));
        }
    }
    log_line('gemini failed: status ' . ($last ? $last['status'] : -1) . ', tried ' . implode(', ', $tried));
    return array('ok' => false, 'provider' => 'gemini', 'error' => $last ? ai_error($last, 'Google Gemini') : 'Google Gemini gave no answer.');
}

// ---- OpenAI ----

function openai_base()
{
    return dev_base('openai', 'https://api.openai.com');
}

/* Higher is better for this job: a current, inexpensive general model. */
function openai_rank($n, $created)
{
    $score = 0.0;
    if (strncmp($n, 'gpt-', 4) === 0) { $score += 1000; }
    if (strpos($n, 'mini') !== false || strpos($n, 'terra') !== false) { $score += 400; }
    if (strpos($n, 'nano') !== false) { $score += 150; }
    if (strpos($n, 'pro') !== false) { $score -= 500; }
    if (strpos($n, 'preview') !== false) { $score -= 200; }
    $v = ai_first_number($n);
    if ($v !== null) { $score += min($v, 99) * 10; }
    return $score + $created / 1e10;
}

function openai_models($key)
{
    $r = http_send('GET', openai_base() . '/v1/models', array('Authorization' => 'Bearer ' . $key));
    $j = json_decode($r['body'], true);
    if ($r['status'] !== 200 || !is_array($j) || !isset($j['data']) || !is_array($j['data'])) {
        return array(array(), ai_error($r, 'OpenAI'));
    }
    $skip = array('audio', 'realtime', 'image', 'tts', 'transcribe', 'search', 'embedding', 'moderation', 'codex', 'research', 'instruct', 'live', 'whisper', 'dall', 'sora', 'computer', 'guard');
    $rank = array();
    foreach ($j['data'] as $m) {
        if (!isset($m['id']) || !is_string($m['id'])) {
            continue;
        }
        $n = strtolower($m['id']);
        if (!(strncmp($n, 'gpt-', 4) === 0 || strncmp($n, 'chat', 4) === 0 || strncmp($n, 'o', 1) === 0) || ai_has($n, $skip)) {
            continue;
        }
        if (preg_match('/-\d{4}-\d{2}-\d{2}$/', $n)) {
            continue;       // dated copies of the same model
        }
        $rank[$m['id']] = openai_rank($n, isset($m['created']) && is_numeric($m['created']) ? (float) $m['created'] : 0);
    }
    arsort($rank);
    return array(array_keys($rank), null);
}

function ask_openai($key, $chosen, $system, $user)
{
    $model = $chosen;
    $working = state_get('openaiWorking');
    if ($model === 'auto' || $model === '') {
        if (is_string($working) && $working !== '') {
            $model = $working;
        } else {
            list($found, $err) = openai_models($key);
            if (!$found) {
                return array('ok' => false, 'provider' => 'openai', 'error' => $err !== null ? $err : 'OpenAI listed no usable models for this key.');
            }
            $model = $found[0];
        }
    }
    $headers = array('Authorization' => 'Bearer ' . $key, 'Content-Type' => 'application/json');
    $r = http_send('POST', openai_base() . '/v1/responses', $headers, json_encode(array('model' => $model, 'instructions' => $system, 'input' => $user)), 110);
    $t = $r['status'] === 200 ? ai_reply_text($r['body']) : null;
    if ($t !== null) {
        if ($working !== $model) { state_set(array('openaiWorking' => $model)); }
        return array('ok' => true, 'text' => $t, 'provider' => 'openai', 'model' => $model);
    }
    if (in_array($r['status'], array(404, 400, 405), true)) {
        $body2 = json_encode(array('model' => $model, 'messages' => array(array('role' => 'system', 'content' => $system), array('role' => 'user', 'content' => $user))));
        $r2 = http_send('POST', openai_base() . '/v1/chat/completions', $headers, $body2, 110);
        $t2 = $r2['status'] === 200 ? ai_reply_text($r2['body']) : null;
        if ($t2 !== null) {
            if ($working !== $model) { state_set(array('openaiWorking' => $model)); }
            return array('ok' => true, 'text' => $t2, 'provider' => 'openai', 'model' => $model);
        }
        if ($r2['status'] !== 404) {
            $r = $r2;
        }
    }
    if ($working === $model) {
        state_set(array('openaiWorking' => null));      // the remembered model has stopped working: choose afresh next time
    }
    log_line('openai failed: status ' . $r['status'] . ', model ' . $model);
    return array('ok' => false, 'provider' => 'openai', 'error' => ai_error($r, 'OpenAI'));
}

// ---- Entry points ----

function ai_ask($provider, $geminiModel, $openaiModel, $system, $user)
{
    $gKey = key_get('gemini');
    $oKey = key_get('openai');
    if ($provider === 'off') {
        return array('ok' => false, 'error' => 'off');
    }
    $order = $provider === 'gemini' ? array('gemini') : ($provider === 'openai' ? array('openai') : array('gemini', 'openai'));
    $first = null;
    foreach ($order as $p) {
        $r = null;
        if ($p === 'gemini' && $gKey !== null) {
            $r = ask_gemini($gKey, $geminiModel, $system, $user);
        } elseif ($p === 'openai' && $oKey !== null) {
            $r = ask_openai($oKey, $openaiModel, $system, $user);
        }
        if ($r !== null) {
            if (!empty($r['ok'])) {
                return $r;
            }
            if ($first === null) {
                $first = $r;
            }
        }
    }
    return $first !== null ? $first : array('ok' => false, 'error' => 'no_key');
}

function ai_models($provider)
{
    $name = $provider === 'gemini' ? 'gemini' : 'openai';
    $k = key_get($name);
    if ($k === null) {
        return array('ok' => false, 'error' => 'no_key');
    }
    list($models, $err) = $name === 'gemini' ? gemini_models($k) : openai_models($k);
    return $err === null ? array('ok' => true, 'models' => $models) : array('ok' => false, 'error' => $err);
}

// ---------------------------------------------------------------- public look-ups for the page (weather, places, radar)

/* The page may only read public weather and place look-ups through this file. */
function net_get($url)
{
    $u = parse_url($url);
    $allowed = array('api.open-meteo.com', 'geocoding-api.open-meteo.com', 'api.postcodes.io', 'api.rainviewer.com');
    if (!is_array($u) || !isset($u['scheme'], $u['host']) || $u['scheme'] !== 'https' || !in_array(strtolower($u['host']), $allowed, true) || isset($u['user']) || isset($u['port'])) {
        return array('ok' => false, 'error' => 'not_allowed');
    }
    $host = strtolower($u['host']);
    if (dev_mode() && $host === 'api.open-meteo.com') {
        $url = dev_base('weather', 'https://api.open-meteo.com') . (isset($u['path']) ? $u['path'] : '') . '?' . (isset($u['query']) ? $u['query'] : '');
    } elseif (dev_mode() && $host === 'api.rainviewer.com') {
        $url = dev_base('radar', 'https://api.rainviewer.com') . (isset($u['path']) ? $u['path'] : '');
    }
    $r = http_send('GET', $url, array('Accept' => 'application/json'));
    return array('ok' => $r['status'] >= 200 && $r['status'] < 300, 'status' => $r['status'], 'body' => $r['status'] === 0 ? '' : $r['body']);
}

/* One small picture (a radar or map tile), handed to the page as text so nothing in the page loads from the internet. */
function net_image($url)
{
    $u = parse_url($url);
    $host = is_array($u) && isset($u['host']) ? strtolower($u['host']) : '';
    $ok = $host === 'server.arcgisonline.com' || $host === 'rainviewer.com' || substr($host, -15) === '.rainviewer.com';
    if (!is_array($u) || !isset($u['scheme']) || $u['scheme'] !== 'https' || !$ok || isset($u['user']) || isset($u['port'])) {
        return array('ok' => false, 'error' => 'not_allowed');
    }
    if (dev_mode() && dev_base('radar', '') !== '') {
        $url = dev_base('radar', '') . (isset($u['path']) ? $u['path'] : '');
    }
    $r = http_send('GET', $url, array('Accept' => 'image/png,image/jpeg,image/*'), null, 20);
    // Trust the file itself, not the label on it: PNG and JPEG files start with fixed bytes.
    $type = strncmp($r['body'], "\x89PNG", 4) === 0 ? 'image/png' : (strncmp($r['body'], "\xFF\xD8", 2) === 0 ? 'image/jpeg' : '');
    if ($r['status'] < 200 || $r['status'] >= 300 || $type === '' || strlen($r['body']) >= 1500000) {
        return array('ok' => false, 'status' => $r['status']);
    }
    return array('ok' => true, 'type' => $type, 'data' => base64_encode($r['body']));
}

// ---------------------------------------------------------------- calendar
//
// On the Mac the app wrote into the calendars set up in macOS. A NAS has no such thing, so here:
//   - the coach's own events (the 7-day plan and recorded workouts) are kept in data/calendar and published
//     as a feed (calendar.php) that a phone, tablet or computer subscribes to once;
//   - the appointments to plan around are read from calendar addresses you add ("secret address in iCal format").

define('FEED_ID', 'nas-feed');
define('CAL_TAG', '[Health Coach | ');

function cal_sources()
{
    $s = data_read('sources');
    return isset($s['list']) && is_array($s['list']) ? $s['list'] : array();
}

function cal_list()
{
    $out = array(array('id' => FEED_ID, 'title' => 'Health Coach feed', 'account' => 'On the NAS', 'writable' => true, 'kind' => 'feed'));
    foreach (cal_sources() as $s) {
        $out[] = array('id' => $s['id'], 'title' => $s['label'], 'account' => $s['host'], 'writable' => false, 'kind' => 'address',
            'error' => isset($s['error']) ? $s['error'] : '', 'checked' => isset($s['checked']) ? $s['checked'] : 0);
    }
    return $out;
}

function cal_status()
{
    return array('status' => 'granted', 'calendars' => cal_list(), 'dashboard' => dashboard_calendar_available());
}

function is_calendar_text($body)
{
    return is_string($body) && strpos($body, 'BEGIN:VCALENDAR') !== false && strpos($body, 'END:VCALENDAR') !== false;
}

/* Only public https addresses: a calendar address must not be a way to reach other devices at home. */
function public_https_url($url)
{
    $url = preg_replace('/^webcals?:/i', 'https:', trim((string) $url));
    $u = parse_url($url);
    if (dev_mode() && is_array($u) && isset($u['scheme'], $u['host'])) {
        return $url;        // developer testing only: a stand-in calendar on the NAS itself
    }
    if (!is_array($u) || !isset($u['scheme'], $u['host']) || strtolower($u['scheme']) !== 'https' || isset($u['user']) || strlen($url) > 2000) {
        return null;
    }
    $host = strtolower($u['host']);
    if (filter_var($host, FILTER_VALIDATE_IP) || strpos($host, '.') === false) {
        return null;
    }
    $ips = @gethostbynamel($host);
    if (is_array($ips)) {
        foreach ($ips as $ip) {
            if (!filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE)) {
                return null;
            }
        }
    }
    return $url;
}

/* Returns array(text or null, problem). */
function cal_download($url)
{
    $r = http_send('GET', $url, array('Accept' => 'text/calendar, */*'), null, 45, true);
    if (is_calendar_text($r['body'])) {
        return array($r['body'], '');
    }
    if ($r['status'] === 403 || $r['status'] === 404) {
        return array(null, 'The calendar address was not accepted. If you reset it, add the new secret address.');
    }
    if ($r['status'] > 0) {
        return array(null, 'The address answered, but not with a calendar (code ' . $r['status'] . ').');
    }
    return array(null, 'The NAS could not reach the calendar (' . $r['error'] . ').');
}

/* The calendar text for one source: a copy up to 10 minutes old is good enough; an older copy stands in if the download fails. */
function cal_text($src, $force = false)
{
    $name = 'ics-' . $src['id'];
    $saved = data_read($name);
    $age = isset($saved['at']) ? time() - (int) $saved['at'] : PHP_INT_MAX;
    if (!$force && isset($saved['body']) && $age >= 0 && $age < 600) {
        return array($saved['body'], '');
    }
    list($body, $problem) = cal_download($src['url']);
    if ($body !== null) {
        data_write($name, array('at' => time(), 'body' => $body));
        return array($body, '');
    }
    if (isset($saved['body']) && $age < 3 * 86400) {
        return array($saved['body'], $problem);
    }
    return array(null, $problem);
}

function cal_source_add($url, $label)
{
    $clean = public_https_url($url);
    if ($clean === null) {
        return array('ok' => false, 'error' => 'That does not look like a calendar address. It should start with https:// (or webcal://) and end in .ics.');
    }
    $list = cal_sources();
    foreach ($list as $s) {
        if ($s['url'] === $clean) {
            return array('ok' => false, 'error' => 'That calendar is already in the list as “' . $s['label'] . '”.');
        }
    }
    if (count($list) >= 12) {
        return array('ok' => false, 'error' => 'Twelve calendars is the limit. Remove one first.');
    }
    list($body, $problem) = cal_download($clean);
    if ($body === null) {
        return array('ok' => false, 'error' => $problem);
    }
    $label = trim(preg_replace('/\s+/', ' ', (string) $label));
    if ($label === '' && preg_match('/^X-WR-CALNAME:(.+?)\r?$/m', $body, $m)) {
        $label = trim(kc_plain($m[1]));
    }
    // An email address as a name says too much on a shared screen: keep the part before the @.
    $label = preg_replace('/@.*$/', '', $label);
    if ($label === '') {
        $label = 'Calendar ' . (count($list) + 1);
    }
    $id = 'ics-' . substr(bin2hex(random_bytes(6)), 0, 10);
    $src = array('id' => $id, 'label' => function_exists('mb_substr') ? mb_substr($label, 0, 60) : substr($label, 0, 60), 'url' => $clean,
        'host' => strtolower((string) parse_url($clean, PHP_URL_HOST)), 'added' => time(), 'checked' => time(), 'error' => '');
    $lock = data_lock('sources');
    $list = cal_sources();
    $list[] = $src;
    data_write('sources', array('list' => $list));
    data_unlock($lock);
    data_write('ics-' . $id, array('at' => time(), 'body' => $body));
    log_line('calendar: address added (' . $src['host'] . ')');
    return array('ok' => true, 'id' => $id, 'label' => $src['label'], 'calendars' => cal_list(), 'dashboard' => dashboard_calendar_available());
}

function cal_source_remove($id)
{
    $lock = data_lock('sources');
    $list = array_values(array_filter(cal_sources(), function ($s) use ($id) { return $s['id'] !== $id; }));
    data_write('sources', array('list' => $list));
    data_unlock($lock);
    if (preg_match('/^ics-[a-f0-9]{6,12}$/', $id)) {
        data_remove('ics-' . $id);
    }
    return array('ok' => true, 'calendars' => cal_list(), 'dashboard' => dashboard_calendar_available());
}

/* The calendar already set up for the Kindle dashboard on this NAS, if there is one. Read only when asked. */
function dashboard_calendar_url()
{
    foreach (array('/../dashboard/config.php', '/../cal/config.php') as $rel) {
        $file = __DIR__ . $rel;
        $text = is_readable($file) ? @file_get_contents($file, false, null, 0, 20000) : false;
        if ($text !== false && preg_match('/^\s*\$CALENDAR_URL\s*=\s*([\'"])(.+?)\1\s*;/m', $text, $m)) {
            $u = public_https_url($m[2]);
            if ($u !== null) {
                return $u;
            }
        }
    }
    return null;
}

function dashboard_calendar_available()
{
    $u = dashboard_calendar_url();
    if ($u === null) {
        return false;
    }
    foreach (cal_sources() as $s) {
        if ($s['url'] === $u) {
            return false;
        }
    }
    return true;
}

function local_stamp($ts)
{
    $d = new DateTime('@' . $ts);
    $d->setTimezone(coach_tz());
    return $d->format('Y-m-d\TH:i');
}

/* Appointments to plan around, from the ticked calendar addresses. Whole-day events, events marked free and
   the coach's own events are left out. Times come back as local wall-clock time. */
function cal_busy($ids, $from, $to)
{
    if (!preg_match('/^\d{4}-\d\d-\d\d/', $from) || !preg_match('/^\d{4}-\d\d-\d\d/', $to)) {
        return array('ok' => false, 'error' => 'bad_dates');
    }
    $first = kc_day_from_text(substr($from, 0, 10));
    $last = kc_day_from_text(substr($to, 0, 10));
    $lo = (new DateTime(substr($from, 0, 10) . ' 00:00:00', coach_tz()))->getTimestamp();
    $hi = (new DateTime(substr($to, 0, 10) . ' 00:00:00', coach_tz()))->getTimestamp();
    $hits = array();
    $problems = array();
    $changed = false;
    $list = cal_sources();
    foreach ($list as $i => $src) {
        if (!in_array($src['id'], $ids, true)) {
            continue;
        }
        list($body, $problem) = cal_text($src);
        if ($problem !== (isset($src['error']) ? $src['error'] : '')) {
            $list[$i]['error'] = $problem;
            $changed = true;
        }
        if ($problem !== '') {
            $problems[] = $src['label'] . ': ' . $problem;
        }
        if ($body === null) {
            continue;
        }
        $parsed = kc_parse($body, coach_tz(), $first, $last);
        foreach ($parsed['events'] as $e) {
            if ($e['allday'] || $e['free'] || $e['own'] || $e['te'] <= $e['ts'] || $e['te'] <= $lo || $e['ts'] >= $hi) {
                continue;
            }
            $hits[] = array('start' => local_stamp($e['ts']), 'end' => local_stamp($e['te']), 'title' => $e['title']);
        }
    }
    if ($changed) {
        $lock = data_lock('sources');
        data_write('sources', array('list' => $list));
        data_unlock($lock);
    }
    $out = array('ok' => true, 'events' => $hits);
    if ($problems) {
        $out['problems'] = $problems;
    }
    return $out;
}

function cal_store()
{
    $c = data_read('calendar');
    return array('next' => isset($c['next']) ? (int) $c['next'] : 1, 'events' => isset($c['events']) && is_array($c['events']) ? $c['events'] : array());
}

/* The coach's own events between two local times. */
function cal_events($id, $from, $to)
{
    if ($id !== FEED_ID) {
        return array('ok' => false, 'error' => 'calendar_missing');
    }
    $c = cal_store();
    $mine = array();
    foreach ($c['events'] as $e) {
        if ($e['start'] >= $from && $e['start'] <= $to) {
            $mine[] = array('id' => $e['id'], 'title' => $e['title'], 'start' => $e['start'], 'end' => $e['end'], 'notes' => $e['notes']);
        }
    }
    return array('ok' => true, 'events' => $mine);
}

function cal_valid($d)
{
    return is_array($d) && isset($d['start'], $d['end'], $d['notes']) && is_string($d['start']) && is_string($d['end']) && is_string($d['notes'])
        && preg_match('/^\d{4}-\d\d-\d\dT\d\d:\d\d$/', $d['start']) && preg_match('/^\d{4}-\d\d-\d\dT\d\d:\d\d$/', $d['end'])
        && $d['end'] > $d['start'] && strpos($d['notes'], CAL_TAG) !== false && strlen($d['notes']) < 20000;
}

function cal_apply($id, $create, $update, $remove)
{
    if ($id !== FEED_ID) {
        return array('ok' => false, 'error' => 'calendar_missing');
    }
    $lock = data_lock('calendar');
    $c = cal_store();
    $created = $updated = $removed = $failed = 0;
    $byId = array();
    foreach ($c['events'] as $i => $e) {
        $byId[$e['id']] = $i;
    }
    foreach ($create as $d) {
        if (!cal_valid($d)) {
            $failed++;
            continue;
        }
        $c['events'][] = array('id' => 'e' . $c['next']++, 'title' => isset($d['title']) && is_string($d['title']) ? substr($d['title'], 0, 300) : 'Workout',
            'start' => $d['start'], 'end' => $d['end'], 'notes' => $d['notes'], 'at' => time(), 'seq' => 0);
        $created++;
    }
    foreach ($update as $d) {
        if (!cal_valid($d) || !isset($d['id']) || !is_string($d['id']) || !isset($byId[$d['id']])) {
            $failed++;
            continue;
        }
        $i = $byId[$d['id']];
        $c['events'][$i]['title'] = isset($d['title']) && is_string($d['title']) ? substr($d['title'], 0, 300) : 'Workout';
        $c['events'][$i]['start'] = $d['start'];
        $c['events'][$i]['end'] = $d['end'];
        $c['events'][$i]['notes'] = $d['notes'];
        $c['events'][$i]['at'] = time();
        $c['events'][$i]['seq'] = (isset($c['events'][$i]['seq']) ? (int) $c['events'][$i]['seq'] : 0) + 1;
        $updated++;
    }
    foreach ($remove as $rid) {
        if (is_string($rid) && isset($byId[$rid]) && isset($c['events'][$byId[$rid]])) {
            unset($c['events'][$byId[$rid]]);
            $removed++;
        }
    }
    // Recorded workouts older than about 14 months drop off the feed, so it never grows without end.
    $cut = (new DateTime('now', coach_tz()))->modify('-430 days')->format('Y-m-d\TH:i');
    $c['events'] = array_values(array_filter($c['events'], function ($e) use ($cut) { return $e['start'] >= $cut; }));
    $ok = data_write('calendar', $c);
    data_unlock($lock);
    if (!$ok) {
        return array('ok' => false, 'error' => 'The NAS could not save the calendar feed.');
    }
    return array('ok' => $failed === 0 || $created + $updated + $removed > 0, 'created' => $created, 'updated' => $updated, 'removed' => $removed, 'failed' => $failed);
}

// ---------------------------------------------------------------- the small files the page keeps

function store_names()
{
    return array('settings', 'cache', 'log', 'ai', 'sent', 'ask');
}

function store_revs()
{
    $out = array('keys' => data_rev('keys'));
    foreach (store_names() as $n) {
        $out[$n] = data_rev($n);
    }
    return $out;
}

// ---------------------------------------------------------------- answer

$op = $M['op'];
switch ($op) {
    case 'info':
        json_out(200, array('version' => COACH_VERSION, 'keys' => keys_status(), 'login' => array('supported' => false, 'enabled' => false),
            'test' => false, 'platform' => 'nas', 'feed' => 'calendar.php', 'tz' => coach_tz()->getName(), 'revs' => store_revs()));

    case 'store.get':
        $name = arg('name');
        if (!in_array($name, store_names(), true)) {
            json_out(200, array('value' => null));
        }
        json_out(200, array('value' => data_raw($name), 'rev' => data_rev($name)));

    case 'store.set':
        $name = arg('name');
        $value = arg('value');
        if (!in_array($name, store_names(), true) || $value === '') {
            json_out(200, array('ok' => false));
        }
        json_decode($value);
        if (json_last_error() !== JSON_ERROR_NONE) {
            json_out(200, array('ok' => false));
        }
        $ok = data_write_raw($name, $value);
        json_out(200, array('ok' => $ok, 'rev' => data_rev($name)));

    case 'store.revs':
        json_out(200, store_revs());

    case 'keys.status':
        json_out(200, keys_status());

    case 'keys.set':
        $name = arg('name');
        $value = trim(arg('value'));
        if (strlen($value) > 4000 || !preg_match('/^[\x21-\x7e]*$/', $value)) {
            $st = keys_status();
            $st['ok'] = false;
            $st['error'] = 'That does not look like an API key.';
            json_out(200, $st);
        }
        $ok = key_set($name, $value === '' ? null : $value);
        if ($name === 'garmin') {
            garmin_forget();
        }
        if ($name === 'gemini') {
            state_set(array('geminiWorking' => null));
        }
        if ($name === 'openai') {
            state_set(array('openaiWorking' => null));
        }
        log_line('key ' . ($value === '' ? 'removed' : 'saved') . ': ' . $name);
        $st = keys_status();
        $st['ok'] = $ok;
        if (!$ok) {
            $st['error'] = 'The NAS could not save the key.';
        }
        json_out(200, $st);

    case 'garmin.get':
        json_out(200, garmin_get(arg('path'), isset($M['query']) && is_array($M['query']) ? array_map('strval', $M['query']) : array()));

    case 'garmin.test':
        json_out(200, garmin_test());

    case 'intervals.test':
        json_out(200, iv_test());

    case 'intervals.push':
        json_out(200, iv_push(arg('payload'), isset($M['knownId']) && is_numeric($M['knownId']) ? (int) $M['knownId'] : null));

    case 'intervals.remove':
        if (!isset($M['id']) || !is_numeric($M['id'])) {
            json_out(200, array('ok' => false, 'error' => 'No workout to remove.'));
        }
        json_out(200, iv_remove((int) $M['id']));

    case 'net.get':
        json_out(200, net_get(arg('url')));

    case 'net.image':
        json_out(200, net_image(arg('url')));

    case 'ai.ask':
        json_out(200, ai_ask(arg('provider'), arg('geminiModel'), arg('openaiModel'), arg('system'), arg('user')));

    case 'ai.models':
        json_out(200, ai_models(arg('provider')));

    case 'cal.status':
    case 'cal.request':
        json_out(200, cal_status());

    case 'cal.events':
        json_out(200, cal_events(arg('id'), arg('from'), arg('to')));

    case 'cal.busy':
        json_out(200, cal_busy(isset($M['ids']) && is_array($M['ids']) ? array_values(array_filter($M['ids'], 'is_string')) : array(), arg('from'), arg('to')));

    case 'cal.apply':
        json_out(200, cal_apply(arg('id'), isset($M['create']) && is_array($M['create']) ? $M['create'] : array(),
            isset($M['update']) && is_array($M['update']) ? $M['update'] : array(), isset($M['remove']) && is_array($M['remove']) ? $M['remove'] : array()));

    case 'cal.source.add':
        json_out(200, cal_source_add(arg('url'), arg('label')));

    case 'cal.source.dashboard':
        $u = dashboard_calendar_url();
        if ($u === null) {
            json_out(200, array('ok' => false, 'error' => 'No calendar address was found in the Kindle dashboard’s settings.'));
        }
        json_out(200, cal_source_add($u, arg('label')));

    case 'cal.source.remove':
        json_out(200, cal_source_remove(arg('id')));

    case 'log':
        log_line('screen: ' . substr(arg('text'), 0, 600));
        json_out(200, array('ok' => true));

    default:
        json_out(400, array('__error' => 'Unknown request'));
}
