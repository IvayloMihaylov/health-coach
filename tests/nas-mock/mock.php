<?php
/* Developer stand-in for Garmin, Gemini, OpenAI and Intervals.icu, for testing the NAS build on the NAS itself.
   Lives only in the test copy (coach-dev); the real app never calls it. Good keys are the ones in tests/ui.sh. */
error_reporting(0);
$p = isset($_SERVER['PATH_INFO']) ? $_SERVER['PATH_INFO'] : '';
$method = $_SERVER['REQUEST_METHOD'];
$auth = isset($_SERVER['HTTP_AUTHORIZATION']) ? $_SERVER['HTTP_AUTHORIZATION'] : (isset($_SERVER['REDIRECT_HTTP_AUTHORIZATION']) ? $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] : '');
$body = file_get_contents('php://input');
$stateFile = __DIR__ . '/state.json';
$state = is_file($stateFile) ? json_decode(file_get_contents($stateFile), true) : null;
if (!is_array($state)) { $state = array('events' => array(), 'log' => array(), 'scenario' => '', 'asks' => 0); }
$state['log'][] = $method . ' ' . $p;
function save() { global $state, $stateFile; file_put_contents($stateFile, json_encode($state), LOCK_EX); }
function send($code, $obj, $type = 'application/json') { save(); http_response_code($code); header('Content-Type: ' . $type); echo is_string($obj) ? $obj : json_encode($obj); exit; }
function b64u($s) { return rtrim(strtr(base64_encode($s), '+/', '-_'), '='); }

if ($p === '/__state') { send(200, $state); }
if ($p === '/__reset') { $state = array('events' => array(), 'log' => array(), 'scenario' => isset($_GET['scenario']) ? $_GET['scenario'] : '', 'asks' => 0); send(200, array('ok' => true)); }
$sc = $state['scenario'];

// Garmin
if (substr($p, -23) === '/personal-api-key/token') {
    if ($auth !== 'ApiKey good-garmin-key-1234567890') { send(401, array('message' => 'invalid')); }
    send(200, 'e30.' . b64u(json_encode(array('exp' => time() + 86400))) . '.sig', 'text/plain');
}
// Gemini
if ($p === '/v1beta/models' && $method === 'GET') {
    if (!isset($_SERVER['HTTP_X_GOOG_API_KEY']) || $_SERVER['HTTP_X_GOOG_API_KEY'] !== 'good-gemini-key-1234567890') { send(403, array('error' => array('message' => 'API key not valid.'))); }
    $m = function ($n) { return array('name' => 'models/' . $n, 'supportedGenerationMethods' => array('generateContent')); };
    send(200, array('models' => array($m('gemini-flash-latest'), $m('gemini-3-flash'), $m('gemini-3-pro'))));
}
if (strncmp($p, '/v1beta/models/', 15) === 0 && $method === 'POST') {
    if (!isset($_SERVER['HTTP_X_GOOG_API_KEY']) || $_SERVER['HTTP_X_GOOG_API_KEY'] !== 'good-gemini-key-1234567890') { send(403, array('error' => array('message' => 'API key not valid.'))); }
    if (strpos($body, 'His request:') === false) { send(200, file_get_contents(__DIR__ . '/note.json')); }
    $text = preg_match('/His request: \\\\"([^\\\\]*)\\\\"/', $body, $mm) ? $mm[1] : '';
    $again = strpos($body, 'previous answer could not be used') !== false;
    $state['asks']++;
    $good = array('sport' => 'run', 'title' => 'Tempo treadmill run', 'day' => strpos($text, 'tomorrow') !== false ? 'tomorrow' : 'today', 'minutes' => 40, 'effort' => 'steady',
        'summary' => 'A 40 minute treadmill run with three short tempo blocks in the middle.', 'why' => 'Sleep 82 and HRV in range, and your legs have had two easy days.', 'caution' => '',
        'intervals_description' => "- Easy jog 10m Z1-Z2 HR intensity=warmup\n3x\n- 5k effort 5m Z3 HR intensity=interval\n- Easy jog 3m Z2 HR intensity=recovery\n- Walk 6m Z1 HR intensity=cooldown");
    $weights = array('sport' => 'weights', 'title' => 'Shoulders and chest', 'day' => 'today', 'minutes' => 40, 'effort' => 'steady',
        'summary' => 'Five dumbbell exercises for shoulders and chest, then a short core finisher.', 'why' => 'Shoulders and chest have had a week off; legs stay out of it.', 'caution' => 'Your glutes are still recovering, so stay seated for the presses.',
        'intervals_description' => "Dumbbell bench press: 3 sets of 10\nSeated shoulder press: 3 sets of 8\nIncline press: 3 sets of 10\nLateral raises: 3 sets of 12\nPush-ups on the bench: 2 sets of 12\n\n- Warm-up 5m intensity=warmup\n- Dumbbell bench press 7m press lap intensity=active\n- Seated shoulder press 7m press lap intensity=active\n- Incline press 7m press lap intensity=active\n- Lateral raises 5m press lap intensity=active\n- Push-ups on the bench 4m press lap intensity=active\n- Stretch 5m intensity=cooldown");
    $bad = $good; $bad['intervals_description'] = "- Easy jog 10m Z1-Z2 HR intensity=warmup\n- Tempo 20m 85% intensity=interval\n- Walk 10m Z1 HR intensity=cooldown";
    if (strpos($text, 'nonetest') !== false) { $out = array('sport' => 'none', 'title' => '', 'day' => 'today', 'minutes' => 0, 'effort' => 'easy', 'summary' => '', 'why' => '', 'caution' => 'A swim needs a pool, which is not in your kit list.', 'intervals_description' => ''); }
    elseif (strpos($text, 'badtest') !== false) { $out = $bad; }
    elseif (strpos($text, 'retrytest') !== false) { $out = $again ? $good : $bad; }
    elseif (strpos($text, 'garbletest') !== false) { $out = 'Sorry, I cannot do that.'; }
    else { $out = preg_match('/dumbbell|weights|shoulder/', $text) ? $weights : $good; }
    send(200, array('candidates' => array(array('content' => array('parts' => array(array('text' => is_string($out) ? $out : "```json\n" . json_encode($out) . "\n```")))))));
}
// OpenAI
if ($p === '/v1/models') { $auth === 'Bearer good-openai-key-1234567890' ? send(200, array('data' => array(array('id' => 'gpt-5.5'), array('id' => 'gpt-5.5-mini')))) : send(401, array('error' => array('message' => 'Incorrect API key provided.'))); }
if ($p === '/v1/responses') {
    if ($auth !== 'Bearer good-openai-key-1234567890') { send(401, array('error' => array('message' => 'Incorrect API key provided.'))); }
    $note = json_decode(file_get_contents(__DIR__ . '/note.json'), true);
    send(200, array('output' => array(array('type' => 'reasoning', 'summary' => array(array('text' => 'private thoughts'))), array('type' => 'message', 'content' => array(array('type' => 'output_text', 'text' => $note['candidates'][0]['content']['parts'][0]['text']))))));
}
// Intervals.icu
if (strncmp($p, '/api/v1/athlete/0', 17) === 0) {
    if ($auth !== 'Basic ' . base64_encode('API_KEY:good-intervals-key-1234567890')) { send(401, array('status' => 401, 'error' => 'Unauthorized', 'message' => 'Invalid API key')); }
    if ($p === '/api/v1/athlete/0' && $method === 'GET') { send(200, array('id' => 'i12345', 'name' => 'Test Athlete', 'icu_garmin_upload_workouts' => $sc !== 'noupload', 'icu_garmin_training' => true)); }
    if ($p === '/api/v1/athlete/0/events' && $method === 'GET') {
        $o = isset($_GET['oldest']) ? $_GET['oldest'] : ''; $n = isset($_GET['newest']) ? $_GET['newest'] : '9';
        send(200, array_values(array_filter($state['events'], function ($e) use ($o, $n) { $d = substr($e['start_date_local'], 0, 10); return $d >= $o && $d <= $n; })));
    }
    if ($p === '/api/v1/athlete/0/events' && $method === 'POST') {
        if ($sc === 'pushfail') { send(422, array('status' => 422, 'error' => 'Unprocessable Entity', 'message' => 'Workout text could not be parsed')); }
        $e = json_decode($body, true); $e['id'] = 9000 + count($state['events']) + 1 + $state['asks'] * 0; $e['push_errors'] = array(); $e['created_by'] = $method;
        $state['events'][] = $e; send(200, $e);
    }
    if (preg_match('#^/api/v1/athlete/0/events/(\d+)$#', $p, $m)) {
        foreach ($state['events'] as $i => $e) {
            if ($e['id'] === (int) $m[1]) {
                if ($method === 'PUT') { $state['events'][$i] = array_merge($e, json_decode($body, true), array('updatedCount' => (isset($e['updatedCount']) ? $e['updatedCount'] : 0) + 1)); send(200, $state['events'][$i]); }
                if ($method === 'DELETE') { array_splice($state['events'], $i, 1); send(200, new stdClass()); }
            }
        }
        send(404, array('status' => 404, 'error' => 'Not Found'));
    }
    send(404, new stdClass());
}
// Garmin data pages
if (strncmp($auth, 'Bearer e30.', 11) !== 0) { send(401, new stdClass()); }
if ($sc === 'limit') { save(); header('Retry-After: 600'); http_response_code(429); echo '{}'; exit; }
$map = array('/userprofile/settings' => null, '/activities/search/' => 'activities', '/usersummary/daily' => 'today', '/dailySleepSummariesByDate' => 'sleepRange', '/dailySleep' => 'sleep', '/hrv/daily/' => 'hrv',
    '/bodyBattery/' => 'battery', '/food/logs/' => 'nutrition', '/v2/dailysummaries' => 'summaries', '/maxmet/' => 'vo2', '/heartRateZones' => 'zones');
foreach ($map as $needle => $file) {
    if (strpos($p, $needle) !== false) { send(200, $file === null ? array('id' => 1) : file_get_contents(__DIR__ . '/g-' . $file . '.json')); }
}
send(404, new stdClass());
