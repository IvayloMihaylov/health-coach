<?php
/*
 * Health Coach on the NAS - shared helpers (PHP 7.4 or newer, tested on 8.2).
 *
 * Everything the app keeps lives in the "data" folder next to this file:
 *   settings, the last Garmin and weather readings, the suggestion log, the AI review,
 *   what was sent to Intervals.icu, the last requested workout, the calendar feed,
 *   your API keys and a small log.
 * Each of those is a .php file whose first line stops PHP at once, so opening it in a
 * browser shows nothing; the folder also carries a rule that makes the web server refuse it.
 * No page is ever given a key back: the browser asks this side to fetch, and gets data.
 */

if (!defined('COACH_VERSION')) {
    define('COACH_VERSION', '1.7');
    define('DATA_DIR', __DIR__ . '/data');
    define('GUARD', "<?php exit; ?>\n");
}

// ---------------------------------------------------------------- time zone

function coach_tz()
{
    global $TIMEZONE;
    static $tz = null;
    if ($tz === null) {
        try {
            $tz = new DateTimeZone(is_string($TIMEZONE) && $TIMEZONE !== '' ? $TIMEZONE : 'Europe/London');
        } catch (Exception $e) {
            $tz = new DateTimeZone('Europe/London');
        }
        date_default_timezone_set($tz->getName());
    }
    return $tz;
}

// ---------------------------------------------------------------- home network only

function is_home_address($ip, $serverIp)
{
    $ip = preg_replace('/^::ffff:(?=\d+\.)/i', '', trim($ip));
    if (!filter_var($ip, FILTER_VALIDATE_IP)) {
        return false;
    }
    // Private, loopback and link-local addresses are always "home".
    if (!filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE)) {
        return true;
    }
    // IPv6 devices at home share the first half of the NAS's own address.
    $a = @inet_pton($ip);
    $b = @inet_pton($serverIp);
    return $a && $b && strlen($a) === 16 && strlen($b) === 16 && substr($a, 0, 8) === substr($b, 0, 8);
}

function visitor_is_home()
{
    global $HOME_NETWORK_ONLY;
    if (isset($HOME_NETWORK_ONLY) && $HOME_NETWORK_ONLY === false) {
        return true;
    }
    $server = isset($_SERVER['SERVER_ADDR']) ? $_SERVER['SERVER_ADDR'] : '';
    $chain = array(isset($_SERVER['REMOTE_ADDR']) ? $_SERVER['REMOTE_ADDR'] : '127.0.0.1');
    if (!empty($_SERVER['HTTP_X_FORWARDED_FOR'])) {
        $chain = array_merge($chain, explode(',', $_SERVER['HTTP_X_FORWARDED_FOR']));
    }
    foreach ($chain as $ip) {
        if (!is_home_address($ip, $server)) {
            return false;
        }
    }
    return true;
}

// ---------------------------------------------------------------- the data folder

function data_ready()
{
    if (!is_dir(DATA_DIR)) {
        @mkdir(DATA_DIR, 0700, true);
    }
    $rule = DATA_DIR . '/.htaccess';
    if (!is_file($rule)) {
        @file_put_contents($rule, "Require all denied\n");
    }
    return is_dir(DATA_DIR) && is_writable(DATA_DIR);
}

function data_path($name)
{
    return DATA_DIR . '/' . $name . '.php';
}

/* The text kept under a name (JSON), or null. */
function data_raw($name)
{
    $file = data_path($name);
    $raw = is_readable($file) ? @file_get_contents($file) : false;
    if ($raw === false || ($cut = strpos($raw, "\n")) === false) {
        return null;
    }
    return substr($raw, $cut + 1);
}

function data_read($name, $default = array())
{
    $raw = data_raw($name);
    if ($raw === null) {
        return $default;
    }
    $v = json_decode($raw, true);
    return is_array($v) ? $v : $default;
}

function data_write_raw($name, $json)
{
    if (!data_ready()) {
        return false;
    }
    $file = data_path($name);
    $tmp = $file . '.' . mt_rand() . '.tmp.php';      // .php so a half-written copy is never served as text
    if (@file_put_contents($tmp, GUARD . $json) === false) {
        return false;
    }
    @chmod($tmp, 0600);
    if (@rename($tmp, $file)) {
        clearstatcache(true, $file);
        return true;
    }
    @unlink($tmp);
    return false;
}

function data_write($name, $value)
{
    $json = json_encode($value, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    return $json === false ? false : data_write_raw($name, $json);
}

function data_remove($name)
{
    $file = data_path($name);
    return !is_file($file) || @unlink($file);
}

/* Changes whenever the saved copy changes: lets each open page notice what another device saved. */
function data_rev($name)
{
    $file = data_path($name);
    clearstatcache(true, $file);
    if (!is_file($file)) {
        return '';
    }
    return @filemtime($file) . '-' . @filesize($file);
}

function data_lock($name)
{
    if (!data_ready()) {
        return null;
    }
    $h = @fopen(DATA_DIR . '/lock-' . $name . '.php', 'c');
    if ($h) {
        @flock($h, LOCK_EX);
    }
    return $h;
}

function data_unlock($h)
{
    if ($h) {
        @flock($h, LOCK_UN);
        @fclose($h);
    }
}

function log_line($text)
{
    if (!data_ready()) {
        return;
    }
    $file = data_path('coach-log');
    clearstatcache(true, $file);
    if (!is_file($file) || @filesize($file) > 1000000) {
        @file_put_contents($file, GUARD);
    }
    $text = preg_replace('/[\x00-\x08\x0b-\x1f]/', ' ', (string) $text);
    @file_put_contents($file, gmdate('Y-m-d\TH:i:s\Z') . ' ' . substr($text, 0, 700) . "\n", FILE_APPEND | LOCK_EX);
}

// ---------------------------------------------------------------- API keys

function key_names()
{
    return array('garmin', 'gemini', 'openai', 'intervals');
}

function key_get($name)
{
    $k = data_read('keys');
    return isset($k[$name]) && is_string($k[$name]) && $k[$name] !== '' ? $k[$name] : null;
}

/* What the Settings page may know: whether a key is saved, and its last four characters. Never the key. */
function keys_status()
{
    $k = data_read('keys');
    $out = array('storage' => 'nas');
    foreach (key_names() as $n) {
        $v = isset($k[$n]) && is_string($k[$n]) ? $k[$n] : '';
        $out[$n] = array('set' => $v !== '', 'hint' => strlen($v) >= 8 ? substr($v, -4) : '');
    }
    return $out;
}

function key_set($name, $value)
{
    if (!in_array($name, key_names(), true)) {
        return false;
    }
    $lock = data_lock('keys');
    $k = data_read('keys');
    if (is_string($value) && $value !== '') {
        $k[$name] = $value;
    } else {
        unset($k[$name]);
    }
    $ok = data_write('keys', (object) $k);
    data_unlock($lock);
    return $ok;
}

// ---------------------------------------------------------------- small saved state (sign-in token, pauses, working AI model)

function state_get($key, $default = null)
{
    $s = data_read('state');
    return array_key_exists($key, $s) ? $s[$key] : $default;
}

function state_set($changes)
{
    $lock = data_lock('state');
    $s = data_read('state');
    foreach ($changes as $k => $v) {
        if ($v === null) {
            unset($s[$k]);
        } else {
            $s[$k] = $v;
        }
    }
    data_write('state', (object) $s);
    data_unlock($lock);
}

// ---------------------------------------------------------------- developer testing only

/* A file data/dev.php can point the app at a stand-in server. It does not exist in normal use. */
function dev_base($name, $default)
{
    static $dev = null;
    if ($dev === null) {
        $dev = data_read('dev');
    }
    return rtrim(isset($dev[$name]) && is_string($dev[$name]) && $dev[$name] !== '' ? $dev[$name] : $default, '/');
}

function dev_mode()
{
    return is_file(data_path('dev'));
}

// ---------------------------------------------------------------- talking to the outside world

/* Returns array('status' => 0 if it could not connect, 'body', 'headers' (lower-case names), 'error'). */
function http_send($method, $url, $headers = array(), $body = null, $timeout = 30, $follow = false)
{
    $out = array('status' => 0, 'body' => '', 'headers' => array(), 'error' => 'no connection');
    if (!function_exists('curl_init')) {
        $out['error'] = 'PHP on this NAS has no curl support';
        return $out;
    }
    $allowed = dev_mode() ? (CURLPROTO_HTTPS | CURLPROTO_HTTP) : CURLPROTO_HTTPS;
    // The NAS's own certificate list first; the bundled list if that one is missing or out of date.
    foreach (array('', __DIR__ . '/cacert.pem') as $ca) {
        if ($ca !== '' && !is_readable($ca)) {
            continue;
        }
        $got = array();
        $c = curl_init($url);
        curl_setopt($c, CURLOPT_RETURNTRANSFER, true);
        curl_setopt($c, CURLOPT_FOLLOWLOCATION, $follow);
        curl_setopt($c, CURLOPT_MAXREDIRS, 4);
        curl_setopt($c, CURLOPT_CONNECTTIMEOUT, 10);
        curl_setopt($c, CURLOPT_TIMEOUT, $timeout);
        curl_setopt($c, CURLOPT_CUSTOMREQUEST, $method);
        curl_setopt($c, CURLOPT_SSL_VERIFYPEER, true);
        curl_setopt($c, CURLOPT_SSL_VERIFYHOST, 2);
        curl_setopt($c, CURLOPT_ENCODING, '');
        curl_setopt($c, CURLOPT_PROTOCOLS, $allowed);
        curl_setopt($c, CURLOPT_REDIR_PROTOCOLS, $allowed);
        curl_setopt($c, CURLOPT_HEADERFUNCTION, function ($ch, $line) use (&$got) {
            $p = strpos($line, ':');
            if ($p > 0) {
                $got[strtolower(trim(substr($line, 0, $p)))] = trim(substr($line, $p + 1));
            }
            return strlen($line);
        });
        $send = array('Expect:');
        $agent = false;
        foreach ($headers as $k => $v) {
            $send[] = $k . ': ' . $v;
            $agent = $agent || strtolower($k) === 'user-agent';
        }
        if (!$agent) {
            $send[] = 'User-Agent: HealthCoach/' . COACH_VERSION . ' (NAS)';
        }
        curl_setopt($c, CURLOPT_HTTPHEADER, $send);
        if ($body !== null) {
            curl_setopt($c, CURLOPT_POSTFIELDS, $body);
        }
        if ($ca !== '') {
            curl_setopt($c, CURLOPT_CAINFO, $ca);
        }
        $res = curl_exec($c);
        $code = (int) curl_getinfo($c, CURLINFO_HTTP_CODE);
        $errno = curl_errno($c);
        $why = curl_error($c);
        unset($c);
        if ($res !== false && $code > 0) {
            return array('status' => $code, 'body' => $res, 'headers' => $got, 'error' => '');
        }
        $out['error'] = $why !== '' ? $why : 'no connection';
        // Only a certificate problem is worth a second go with the bundled list.
        if (!in_array($errno, array(35, 51, 58, 59, 60, 77, 83), true)) {
            break;
        }
    }
    return $out;
}

function json_out($status, $obj)
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');
    echo json_encode($obj, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE);
    exit;
}
