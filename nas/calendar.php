<?php
/*
 * Health Coach on the NAS - your workouts as a calendar feed.
 *
 * Subscribe to this address once in a calendar app (iPhone, iPad, Mac Calendar, Outlook, Thunderbird):
 *     http://<your NAS>/coach/calendar.php
 * The app on the phone or computer then collects it by itself whenever it is on the home network.
 * It holds the planned sessions for the next 7 days and the workouts Garmin recorded. Read-only.
 */

error_reporting(0);
ini_set('display_errors', '0');

require __DIR__ . '/config.php';
require __DIR__ . '/lib.php';
$tz = coach_tz();

if (!visitor_is_home()) {
    http_response_code(403);
    header('Content-Type: text/plain; charset=utf-8');
    echo "Health Coach only answers devices on the home network.\n";
    exit;
}

function ics_text($s)
{
    return str_replace(array('\\', ';', ',', "\r\n", "\n", "\r"), array('\\\\', '\\;', '\\,', '\\n', '\\n', ''), (string) $s);
}

/* Calendar files wrap long lines; split on whole characters so accents and dashes survive. */
function ics_fold($line)
{
    $chars = preg_split('//u', $line, -1, PREG_SPLIT_NO_EMPTY);
    if ($chars === false) {
        $chars = str_split($line);
    }
    $out = '';
    $len = 0;
    foreach ($chars as $ch) {
        $n = strlen($ch);
        if ($len + $n > 73) {
            $out .= "\r\n ";
            $len = 1;
        }
        $out .= $ch;
        $len += $n;
    }
    return $out;
}

function ics_utc($local, $tz)
{
    try {
        $d = new DateTime(str_replace('T', ' ', $local) . ':00', $tz);
    } catch (Exception $e) {
        return null;
    }
    $d->setTimezone(new DateTimeZone('UTC'));
    return $d->format('Ymd\THis\Z');
}

$store = data_read('calendar');
$events = isset($store['events']) && is_array($store['events']) ? $store['events'] : array();
$settings = data_read('settings');
$on = isset($settings['calendar']['enabled']) ? (bool) $settings['calendar']['enabled'] : true;

$L = array('BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Health Coach//Workouts//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'X-WR-CALNAME:Health Coach', 'X-WR-CALDESC:Planned sessions and recorded workouts from Health Coach', 'X-WR-TIMEZONE:' . $tz->getName(),
    'REFRESH-INTERVAL;VALUE=DURATION:PT1H', 'X-PUBLISHED-TTL:PT1H');
$newest = 0;
if ($on) {
    foreach ($events as $e) {
        if (!isset($e['start'], $e['end'], $e['notes']) || !preg_match('/\[Health Coach \| ([a-z]+:[A-Za-z0-9_.:-]+)/', $e['notes'], $m)) {
            continue;
        }
        $a = ics_utc($e['start'], $tz);
        $b = ics_utc($e['end'], $tz);
        if ($a === null || $b === null) {
            continue;
        }
        $at = isset($e['at']) ? (int) $e['at'] : time();
        $newest = max($newest, $at);
        // The tag line is for the app's own bookkeeping; the calendar shows the rest.
        $body = trim(preg_replace('/\n*\[Health Coach \|[^\]]*\]\s*$/', '', $e['notes']));
        $L[] = 'BEGIN:VEVENT';
        $L[] = 'UID:' . preg_replace('/[^A-Za-z0-9]/', '-', $m[1]) . '@health-coach';
        $L[] = 'DTSTAMP:' . gmdate('Ymd\THis\Z', $at);
        $L[] = 'LAST-MODIFIED:' . gmdate('Ymd\THis\Z', $at);
        $L[] = 'SEQUENCE:' . (isset($e['seq']) ? (int) $e['seq'] : 0);
        $L[] = 'DTSTART:' . $a;
        $L[] = 'DTEND:' . $b;
        $L[] = ics_fold('SUMMARY:' . ics_text(isset($e['title']) ? $e['title'] : 'Workout'));
        $L[] = ics_fold('DESCRIPTION:' . ics_text($body));
        $L[] = 'TRANSP:' . (strpos($m[1], 'plan:') === 0 ? 'OPAQUE' : 'TRANSPARENT');
        $L[] = 'END:VEVENT';
    }
}
$L[] = 'END:VCALENDAR';
$text = implode("\r\n", $L) . "\r\n";

header('Content-Type: text/calendar; charset=utf-8');
header('Content-Disposition: inline; filename="health-coach.ics"');
header('Cache-Control: no-cache, max-age=0');
header('X-Content-Type-Options: nosniff');
if ($newest > 0) {
    header('Last-Modified: ' . gmdate('D, d M Y H:i:s', $newest) . ' GMT');
}
echo $text;
