<?php
/*
 * Health Coach on the NAS - reading a calendar file (.ics), repeating events included.
 * This is the reader from the Kindle calendar page on the same NAS, with two additions:
 * it notes events marked "free" and events the coach itself created, so both can be left out.
 */

function kc_day_number($y, $m, $d)
{
    return (int) floor(gmmktime(0, 0, 0, $m, $d, $y) / 86400);
}

function kc_day_from_text($ymd)     // "2026-12-27" or "20261227"
{
    $ymd = str_replace('-', '', $ymd);
    return kc_day_number((int) substr($ymd, 0, 4), (int) substr($ymd, 4, 2), (int) substr($ymd, 6, 2));
}

function kc_day_text($n)
{
    return gmdate('Y-m-d', $n * 86400);
}

function kc_weekday($n)             // 1 = Monday ... 7 = Sunday
{
    return (int) gmdate('N', $n * 86400);
}

function kc_zone($name, $fallback)
{
    static $zones = array();
    if ($name === '') {
        return $fallback;
    }
    if (!isset($zones[$name])) {
        try {
            $zones[$name] = new DateTimeZone($name);
        } catch (Exception $e) {
            $zones[$name] = $fallback;
        }
    }
    return $zones[$name];
}

/* Splits "NAME;PARAM=x:VALUE" into its parts, respecting quoted parameters. */
function kc_line($line)
{
    if (!preg_match('/^([A-Za-z0-9-]+)((?:;[^=;:]+=(?:"[^"]*"|[^";:,]*)(?:,(?:"[^"]*"|[^";:,]*))*)*):(.*)$/s', $line, $m)) {
        return null;
    }
    $params = array();
    if ($m[2] !== '') {
        preg_match_all('/;([^=;:]+)=("[^"]*"|[^;:]*)/', $m[2], $p, PREG_SET_ORDER);
        foreach ($p as $one) {
            $params[strtoupper($one[1])] = trim($one[2], '"');
        }
    }
    return array(strtoupper($m[1]), $params, $m[3]);
}

/* A date or time from the file: whole-day dates get 'day', timed ones also get 'ts'. */
function kc_when($value, $params, $zone)
{
    $value = trim($value);
    if (preg_match('/^(\d{4})(\d\d)(\d\d)$/', $value, $m)) {
        return array('allday' => true, 'day' => kc_day_number((int) $m[2] ? (int) $m[1] : 1970, (int) $m[2], (int) $m[3]), 'ts' => null, 'zone' => $zone, 'clock' => '');
    }
    if (!preg_match('/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)?(Z?)$/', $value, $m)) {
        return null;
    }
    $own = $m[7] === 'Z' ? new DateTimeZone('UTC') : kc_zone(isset($params['TZID']) ? $params['TZID'] : '', $zone);
    $clock = $m[4] . ':' . $m[5] . ':' . ($m[6] === '' ? '00' : $m[6]);
    $dt = new DateTime($m[1] . '-' . $m[2] . '-' . $m[3] . ' ' . $clock, $own);
    return array(
        'allday' => false,
        'day' => kc_day_number((int) $m[1], (int) $m[2], (int) $m[3]),
        'ts' => $dt->getTimestamp(),
        'zone' => $own,
        'clock' => $clock,
    );
}

function kc_seconds($text)          // "P1DT2H" -> seconds
{
    if (!preg_match('/^\+?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/', trim($text), $m)) {
        return 0;
    }
    $m = array_pad($m, 6, 0);
    return (int) $m[1] * 604800 + (int) $m[2] * 86400 + (int) $m[3] * 3600 + (int) $m[4] * 60 + (int) $m[5];
}

function kc_plain($text)
{
    $text = strtr($text, array('\\\\' => '\\', '\\n' => "\n", '\\N' => "\n", '\\,' => ',', '\\;' => ';'));
    // Old Kindles have no emoji font and draw empty boxes, so drop them.
    $noEmoji = preg_replace('/[\x{1F000}-\x{1FAFF}\x{2600}-\x{27BF}\x{2B00}-\x{2BFF}\x{FE00}-\x{FE0F}\x{200B}-\x{200D}\x{2060}\x{20E3}\x{E0020}-\x{E007F}]/u', '', $text);
    return trim($noEmoji === null ? $text : $noEmoji);
}

function kc_one_line($text)
{
    return trim(preg_replace('/\s+/', ' ', $text));
}


// =====================================================================
//  3. Repeating events
// =====================================================================

function kc_rule($text)
{
    $rule = array('FREQ' => '', 'INTERVAL' => 1, 'COUNT' => 0, 'UNTIL' => '', 'WKST' => 1,
                  'BYDAY' => array(), 'BYMONTHDAY' => array(), 'BYMONTH' => array(), 'BYSETPOS' => array());
    $names = array('MO' => 1, 'TU' => 2, 'WE' => 3, 'TH' => 4, 'FR' => 5, 'SA' => 6, 'SU' => 7);
    foreach (explode(';', strtoupper(trim($text))) as $part) {
        $kv = explode('=', $part, 2);
        if (count($kv) < 2) {
            continue;
        }
        list($k, $v) = $kv;
        if ($k === 'FREQ' || $k === 'UNTIL') {
            $rule[$k] = $v;
        } elseif ($k === 'INTERVAL' || $k === 'COUNT') {
            $rule[$k] = max(1, (int) $v);
        } elseif ($k === 'WKST' && isset($names[$v])) {
            $rule[$k] = $names[$v];
        } elseif ($k === 'BYDAY') {
            foreach (explode(',', $v) as $d) {
                if (preg_match('/^([+-]?\d+)?(MO|TU|WE|TH|FR|SA|SU)$/', $d, $m)) {
                    $rule[$k][] = array((int) $m[1], $names[$m[2]]);
                }
            }
        } elseif ($k === 'BYMONTHDAY' || $k === 'BYMONTH' || $k === 'BYSETPOS') {
            $rule[$k] = array_map('intval', explode(',', $v));
        }
    }
    return $rule;
}

/* Days in the range first..last that match BYDAY, e.g. every SU, 2SU or -1FR. */
function kc_match_weekdays($first, $last, $byday)
{
    $days = array();
    foreach ($byday as $want) {
        list($nth, $wd) = $want;
        $start = $first + ($wd - kc_weekday($first) + 7) % 7;
        $all = $start <= $last ? range($start, $last, 7) : array();
        if ($nth === 0) {
            $days = array_merge($days, $all);
        } else {
            $i = $nth > 0 ? $nth - 1 : count($all) + $nth;
            if (isset($all[$i])) {
                $days[] = $all[$i];
            }
        }
    }
    return $days;
}

function kc_match_month($y, $m, $rule, $defaultDom)
{
    $len = (int) gmdate('t', gmmktime(0, 0, 0, $m, 1, $y));
    $first = kc_day_number($y, $m, 1);
    $byDom = array();
    foreach ($rule['BYMONTHDAY'] as $d) {
        $d = $d < 0 ? $len + 1 + $d : $d;
        if ($d >= 1 && $d <= $len) {
            $byDom[] = $first + $d - 1;
        }
    }
    if ($rule['BYDAY']) {
        $byWd = kc_match_weekdays($first, $first + $len - 1, $rule['BYDAY']);
        return $rule['BYMONTHDAY'] ? array_intersect($byWd, $byDom) : $byWd;
    }
    if ($rule['BYMONTHDAY']) {
        return $byDom;
    }
    return $defaultDom <= $len ? array($first + $defaultDom - 1) : array();
}

/* Every day the rule lands on, from the first event up to $lastDay. */
function kc_rule_days($rule, $startDay, $lastDay)
{
    $y = (int) gmdate('Y', $startDay * 86400);
    $m = (int) gmdate('n', $startDay * 86400);
    $dom = (int) gmdate('j', $startDay * 86400);
    $weekStart = $startDay - (kc_weekday($startDay) - $rule['WKST'] + 7) % 7;
    $step = $rule['INTERVAL'];
    $found = array($startDay);      // the first event always counts

    for ($i = 0; $i < 40000; $i++) {
        $set = array();
        if ($rule['FREQ'] === 'DAILY') {
            $period = $startDay + $i * $step;
            $set[] = $period;
            if ($rule['BYDAY']) {
                $set = array_intersect($set, kc_match_weekdays($period, $period, $rule['BYDAY']));
            }
            if ($rule['BYMONTHDAY']) {
                $len = (int) gmdate('t', $period * 86400);
                $d = (int) gmdate('j', $period * 86400);
                if (!in_array($d, $rule['BYMONTHDAY'], true) && !in_array($d - $len - 1, $rule['BYMONTHDAY'], true)) {
                    $set = array();
                }
            }
        } elseif ($rule['FREQ'] === 'WEEKLY') {
            $period = $weekStart + $i * $step * 7;
            $byday = $rule['BYDAY'] ? $rule['BYDAY'] : array(array(0, kc_weekday($startDay)));
            foreach ($byday as $want) {
                $set[] = $period + ($want[1] - $rule['WKST'] + 7) % 7;
            }
        } elseif ($rule['FREQ'] === 'MONTHLY') {
            $n = $y * 12 + $m - 1 + $i * $step;
            $period = kc_day_number((int) floor($n / 12), $n % 12 + 1, 1);
            $set = kc_match_month((int) floor($n / 12), $n % 12 + 1, $rule, $dom);
        } elseif ($rule['FREQ'] === 'YEARLY') {
            $yy = $y + $i * $step;
            $period = kc_day_number($yy, 1, 1);
            if ($rule['BYDAY'] && !$rule['BYMONTH'] && !$rule['BYMONTHDAY']) {
                $set = kc_match_weekdays($period, kc_day_number($yy, 12, 31), $rule['BYDAY']);
            } else {
                $months = $rule['BYMONTH'] ? $rule['BYMONTH'] : ($rule['BYMONTHDAY'] ? range(1, 12) : array($m));
                foreach ($months as $mm) {
                    if ($mm >= 1 && $mm <= 12) {
                        $set = array_merge($set, kc_match_month($yy, $mm, $rule, $dom));
                    }
                }
            }
        } else {
            break;                  // unknown rule: show the first event only
        }
        if ($period > $lastDay) {
            break;
        }
        if ($rule['BYMONTH'] && $rule['FREQ'] !== 'YEARLY') {
            foreach ($set as $k => $day) {
                if (!in_array((int) gmdate('n', $day * 86400), $rule['BYMONTH'], true)) {
                    unset($set[$k]);
                }
            }
        }
        $set = array_values(array_unique($set));
        sort($set);
        if ($rule['BYSETPOS']) {
            $picked = array();
            foreach ($rule['BYSETPOS'] as $pos) {
                $k = $pos > 0 ? $pos - 1 : count($set) + $pos;
                if (isset($set[$k])) {
                    $picked[] = $set[$k];
                }
            }
            $set = array_values(array_unique($picked));
            sort($set);
        }
        foreach ($set as $day) {
            if ($day <= $startDay) {
                continue;
            }
            if ($day > $lastDay || ($rule['COUNT'] && count($found) >= $rule['COUNT'])) {
                return $found;
            }
            $found[] = $day;
        }
    }
    return $found;
}


// =====================================================================
//  4. Turning the file into a simple list of events
// =====================================================================

function kc_parse($ics, $displayZone, $firstDay, $lastDay)
{
    $ics = preg_replace('/\r?\n[ \t]/', '', $ics);      // join wrapped lines
    $zone = $displayZone;
    if (preg_match('/^X-WR-TIMEZONE:(.+?)\r?$/m', $ics, $m)) {
        $zone = kc_zone(trim($m[1]), $displayZone);
    }

    // Read each event block.
    $events = array();
    $moved = array();               // single changed dates inside a repeating event
    $total = 0;
    $pos = 0;
    while (($start = strpos($ics, 'BEGIN:VEVENT', $pos)) !== false) {
        $end = strpos($ics, 'END:VEVENT', $start);
        if ($end === false) {
            break;
        }
        $pos = $end + 10;
        $total++;
        $ev = array('uid' => 'x' . $total, 'title' => '', 'place' => '', 'start' => null, 'end' => null, 'length' => 0,
                    'rule' => null, 'skip' => array(), 'extra' => array(), 'recurrence' => null, 'cancelled' => false,
                    'free' => false, 'notes' => '');
        $nested = 0;
        foreach (preg_split('/\r?\n/', substr($ics, $start + 12, $end - $start - 12)) as $raw) {
            if (strncmp($raw, 'BEGIN:', 6) === 0) {
                $nested++;          // alarms have their own fields: ignore them
            } elseif (strncmp($raw, 'END:', 4) === 0) {
                $nested--;
            }
            if ($nested > 0 || $raw === '') {
                continue;
            }
            $line = kc_line($raw);
            if (!$line) {
                continue;
            }
            list($name, $params, $value) = $line;
            switch ($name) {
                case 'UID':           $ev['uid'] = $value; break;
                case 'SUMMARY':       $ev['title'] = $value; break;
                case 'LOCATION':      $ev['place'] = $value; break;
                case 'TRANSP':        $ev['free'] = strtoupper(trim($value)) === 'TRANSPARENT'; break;
                case 'DESCRIPTION':   $ev['notes'] = $value; break;
                case 'STATUS':        $ev['cancelled'] = strtoupper(trim($value)) === 'CANCELLED'; break;
                case 'DTSTART':       $ev['start'] = kc_when($value, $params, $zone); break;
                case 'DTEND':         $ev['end'] = kc_when($value, $params, $zone); break;
                case 'DURATION':      $ev['length'] = kc_seconds($value); break;
                case 'RRULE':         $ev['rule'] = kc_rule($value); break;
                case 'RECURRENCE-ID': $ev['recurrence'] = kc_when($value, $params, $zone); break;
                case 'EXDATE':
                case 'RDATE':
                    foreach (explode(',', $value) as $one) {
                        $w = kc_when(preg_replace('/\/.*$/', '', $one), $params, $zone);
                        if ($w) {
                            $ev[$name === 'EXDATE' ? 'skip' : 'extra'][] = $w;
                        }
                    }
                    break;
            }
        }
        if (!$ev['start']) {
            continue;
        }
        if ($ev['recurrence']) {
            $r = $ev['recurrence'];
            $moved[$ev['uid']][$r['allday'] ? 'd' . $r['day'] : 't' . $r['ts']] = true;
        }
        if (!$ev['cancelled']) {
            $events[] = $ev;
        }
    }

    // Work out every date each event falls on.
    $list = array();
    $seen = array();
    foreach ($events as $ev) {
        $s = $ev['start'];
        if ($s['allday']) {
            $days = $ev['end'] ? $ev['end']['day'] - $s['day'] : (int) round($ev['length'] / 86400);
            $length = max(1, $days);
            $spanDays = $length;
        } else {
            $length = $ev['end'] && $ev['end']['ts'] !== null ? $ev['end']['ts'] - $s['ts'] : $ev['length'];
            $length = max(0, $length);
            $spanDays = (int) ceil($length / 86400) + 1;
        }

        $starts = array($s);
        if ($ev['rule'] && !$ev['recurrence']) {
            $until = $ev['rule']['UNTIL'] !== '' ? kc_when($ev['rule']['UNTIL'], array(), $s['zone']) : null;
            $starts = array();
            foreach (kc_rule_days($ev['rule'], $s['day'], $lastDay + 1) as $day) {
                $one = $s;
                $one['day'] = $day;
                if (!$s['allday']) {
                    $dt = new DateTime(kc_day_text($day) . ' ' . $s['clock'], $s['zone']);
                    $one['ts'] = $dt->getTimestamp();
                }
                if ($until && $day !== $s['day']) {
                    $past = ($until['allday'] || $s['allday']) ? $day > $until['day'] : $one['ts'] > $until['ts'];
                    if ($past) {
                        break;
                    }
                }
                $starts[] = $one;
            }
        }
        foreach ($ev['extra'] as $one) {
            $starts[] = $one;
        }

        $skip = $ev['recurrence'] || !isset($moved[$ev['uid']]) ? array() : $moved[$ev['uid']];
        foreach ($ev['skip'] as $one) {
            $skip[$one['allday'] ? 'd' . $one['day'] : 't' . $one['ts']] = true;
        }

        $title = null;
        foreach ($starts as $one) {
            if ($one['day'] > $lastDay + 1 || $one['day'] + $spanDays < $firstDay - 1) {
                continue;
            }
            if (isset($skip['d' . $one['day']]) || ($one['ts'] !== null && isset($skip['t' . $one['ts']]))) {
                continue;
            }
            if ($one['allday']) {
                $from = $one['day'];
                $to = $one['day'] + $length - 1;
                $ts = $te = 0;
            } else {
                $ts = $one['ts'];
                $te = $ts + $length;
                $from = kc_day_from_text(date('Y-m-d', $ts));
                $to = $te > $ts ? kc_day_from_text(date('Y-m-d', $te - 1)) : $from;
            }
            if ($to < $firstDay || $from > $lastDay) {
                continue;
            }
            if ($title === null) {
                $title = kc_one_line(kc_plain($ev['title']));
                $title = $title === '' ? '(No title)' : $title;
                $place = preg_split('/\s*(?:\n|,)\s*/', kc_plain($ev['place']));
                $place = preg_match('/^https?:/i', $place[0]) ? '' : kc_one_line($place[0]);
            }
            $key = $from . '|' . $to . '|' . $ts . '|' . $te . '|' . strtolower($title);
            if (isset($seen[$key])) {
                continue;           // same thing added twice: show it once
            }
            $seen[$key] = true;
            $list[] = array('from' => $from, 'to' => $to, 'ts' => $ts, 'te' => $te,
                            'allday' => $one['allday'] ? 1 : 0, 'title' => $title, 'place' => $place,
                            'free' => $ev['free'] ? 1 : 0, 'own' => strpos($ev['notes'], '[Health Coach |') !== false ? 1 : 0);
        }
    }
    usort($list, 'kc_sort');
    return array('events' => $list, 'total' => $total);
}

function kc_sort($a, $b)
{
    if ($a['from'] !== $b['from']) {
        return $a['from'] < $b['from'] ? -1 : 1;
    }
    if ($a['allday'] !== $b['allday']) {
        return $a['allday'] ? -1 : 1;
    }
    if ($a['ts'] !== $b['ts']) {
        return $a['ts'] < $b['ts'] ? -1 : 1;
    }
    return strcasecmp($a['title'], $b['title']);
}
