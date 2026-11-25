#!/bin/bash
# Deploy either the baseline or the fixed realtime bundle and restart Tomcat.
# Usage: ./deploy.sh baseline|fixed
set -e
MODE="$1"
TC=/Users/noaharno/programer/software/xwiki/apache-tomcat-11.0.22/webapps/xwiki/WEB-INF/lib
T=/Users/noaharno/programer/software/xwiki/apache-tomcat-11.0.22
export JAVA_HOME=/Users/noaharno/Library/Java/JavaVirtualMachines/corretto-25.0.3/Contents/Home

if [ "$MODE" = "baseline" ]; then
  cp /tmp/ab/baseline-wysiwyg.jar "$TC/xwiki-platform-realtime-wysiwyg-webjar-18.1.0.jar"
  cp /tmp/ab/baseline-realtime.jar "$TC/xwiki-platform-realtime-webjar-18.1.0.jar"
else
  cp /tmp/ab/fixed-wysiwyg.jar "$TC/xwiki-platform-realtime-wysiwyg-webjar-18.1.0.jar"
  cp /tmp/ab/fixed-realtime.jar "$TC/xwiki-platform-realtime-webjar-18.1.0.jar"
  cp /tmp/ab/fixed-netflux-api.jar "$TC/xwiki-platform-netflux-api-18.1.0.jar"
fi

$T/bin/shutdown.sh >/dev/null 2>&1 || true
# Wait for the port to be released.
for i in $(seq 1 12); do
  if ! lsof -nP -iTCP:8080 -sTCP:LISTEN >/dev/null 2>&1; then break; fi
  sleep 5
done
# Kill any lingering JVM from a previous start (it holds the Solr lock).
for i in $(seq 1 6); do
  PIDS=$(lsof -nP 2>/dev/null | grep "cache/solr" | awk '{print $2}' | sort -u)
  if [ -z "$PIDS" ]; then break; fi
  echo "killing lingering Tomcat JVM(s): $PIDS"
  kill $PIDS 2>/dev/null || true
  sleep 5
done

$T/bin/startup.sh >/dev/null 2>&1
for i in $(seq 1 30); do
  CODE=$(curl -s -o /dev/null -w "%{http_code}" -m 5 http://localhost:8080/xwiki/ || true)
  if [ "$CODE" = "302" ] || [ "$CODE" = "200" ]; then break; fi
  sleep 5
done
sleep 5
rm -f /tmp/ab/cookie.txt
curl -s -c /tmp/ab/cookie.txt -b /tmp/ab/cookie.txt -m 20 -o /dev/null \
  -d "j_username=admin&j_password=admin" "http://localhost:8080/xwiki/bin/loginsubmit/XWiki/XWikiLogin"
grep JSESSIONID /tmp/ab/cookie.txt | awk '{print $7}' > /tmp/ab/cookie.txt
echo "deployed $MODE, http=$(curl -s -o /dev/null -w '%{http_code}' -m 5 http://localhost:8080/xwiki/), cookie=$(cat /tmp/ab/cookie.txt)"
lsof -nP -iTCP:8080 -sTCP:LISTEN | tail -1
