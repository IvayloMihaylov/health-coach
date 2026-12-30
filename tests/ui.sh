#!/bin/bash
# Developer screen test: ./tests/ui.sh <scenario> <name> [WxH] [keys: all|garmin|none|bad] [time HH:MM] [dark] [script.js] [cal|calnew]
# The tests run with "Update by itself" on unless MANUAL=1 is set.
cd "$(dirname "$0")/.."
SC=${1:-cold}; NAME=${2:-shot}; SIZE=${3:-1240x2300}; KEYS=${4:-all}; TIME=${5:-07:20}; LOOK=${6:-light}; SCRIPT=${7:-tests/ui-default.js}; CAL=${8:-}
TODAY=$(date +%F); PORT=$((8800 + RANDOM % 900)); DIR=$(mktemp -d /tmp/healthcoach.XXXXXX)
AUTO=true; [ -n "$MANUAL" ] && AUTO=false
echo '{"autoUpdate":'$AUTO'}' > $DIR/settings.json
case $KEYS in
  all) echo '{"garmin":"good-garmin-key-1234567890","gemini":"good-gemini-key-1234567890","openai":"good-openai-key-1234567890"}' > $DIR/keys.json;;
  full) echo '{"garmin":"good-garmin-key-1234567890","gemini":"good-gemini-key-1234567890","openai":"good-openai-key-1234567890","intervals":"good-intervals-key-1234567890"}' > $DIR/keys.json;;
  badiv) echo '{"garmin":"good-garmin-key-1234567890","gemini":"good-gemini-key-1234567890","intervals":"wrong-intervals-key-1234567890"}' > $DIR/keys.json;;
  garmin) echo '{"garmin":"good-garmin-key-1234567890"}' > $DIR/keys.json;;
  bad) echo '{"garmin":"wrong-garmin-key-1234567890","gemini":"wrong-gemini-key-1234567890"}' > $DIR/keys.json;;
esac
if [ "$CAL" = "cal" ] || [ "$CAL" = "calnew" ]; then
  cat > $DIR/fake-calendar.json <<JSON
{"status":"granted","next":1,"calendars":[{"id":"g-work","title":"Workouts","account":"Google","writable":true,"kind":"normal"},{"id":"g-main","title":"me@example.com","account":"Google","writable":true,"kind":"normal"},{"id":"x-main","title":"Calendar","account":"Exchange","writable":true,"kind":"normal"},{"id":"hol","title":"UK Holidays","account":"Other","writable":false,"kind":"subscribed"}],
 "events":[{"id":"own-1","calendarId":"x-main","title":"Customer workshop","start":"${TODAY}T11:00","end":"${TODAY}T12:30","notes":""},{"id":"own-2","calendarId":"g-work","title":"Physio","start":"${TODAY}T15:00","end":"${TODAY}T15:30","notes":"my own"},{"id":"own-3","calendarId":"x-main","title":"Holiday","start":"${TODAY}T00:00","end":"${TODAY}T23:59","allDay":true,"notes":""}]}
JSON
  [ "$CAL" = "cal" ] && echo '{"autoUpdate":'$AUTO',"calendar":{"enabled":true,"id":"g-work","name":"Workouts","plan":true,"past":true,"walks":false,"avoid":["x-main"]}}' > $DIR/settings.json
fi
node tests/mock-server.js $PORT $SC $TODAY > $DIR/mock.log 2>&1 &
MOCK=$!; mkdir -p /tmp/coach-shots; sleep 0.6
B=http://127.0.0.1:$PORT
COACH_DATA_DIR=$DIR COACH_GARMIN_BASE=$B COACH_GEMINI_BASE=$B COACH_OPENAI_BASE=$B COACH_WEATHER_BASE=$B COACH_INTERVALS_BASE=$B COACH_RADAR_BASE=$B COACH_NOW=${TODAY}T$TIME COACH_APPEARANCE=$LOOK COACH_EXPORT_PATH=$DIR/export.json \
  "build/Health Coach.app/Contents/MacOS/HealthCoach" --ui-test "$SCRIPT" "/tmp/coach-shots/$NAME.png" --size $SIZE 2>&1 | tail -30
echo "--- intervals events: $(curl -s $B/__events | cut -c1-900)"; echo "--- requests: $(curl -s $B/__log | tr ',' '\n' | wc -l | tr -d ' ')"; kill $MOCK 2>/dev/null; wait $MOCK 2>/dev/null
echo "--- coach.log:"; tail -8 $DIR/coach.log 2>/dev/null; echo "DIR=$DIR"
