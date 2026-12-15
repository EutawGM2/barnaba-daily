set +e
UA='User-Agent: barnaba-daily-probe'
for z in ANZ531 ANZ532 ANZ455 ANZ650; do
  echo "== zone fc $z"; curl -s -H "$UA" "https://api.weather.gov/zones/marine/$z/forecast" | python3 -c "
import json,sys; d=json.load(sys.stdin); p=d.get('properties',{}); print(p.get('updated'), len(p.get('periods',[])))
for x in p.get('periods',[])[:3]: print(' ', x.get('name'), '|', x.get('detailedForecast','')[:300])"
done
for p in "39.01,-76.39" "38.95,-76.38" "38.33,-75.05" "38.72,-75.06"; do
  la=${p%,*}; lo=${p#*,}
  echo "== marine $p"; curl -s "https://marine-api.open-meteo.com/v1/marine?latitude=$la&longitude=$lo&hourly=wave_height,wave_period&length_unit=imperial&forecast_days=1&timezone=America%2FNew_York" | python3 -c "import json,sys; d=json.load(sys.stdin); print(d['latitude'], d['longitude'], d['hourly']['wave_height'][:8], d['hourly']['wave_period'][:4])"
done
echo "== cors"; curl -s -I -H 'Origin: https://x.workers.dev' "https://api.tidesandcurrents.noaa.gov/api/prod/datagetter?product=predictions&datum=MLLW&interval=hilo&station=8575229&date=today&range=48&units=english&time_zone=lst_ldt&format=json&application=barnaba_daily" | grep -i "access-control\|HTTP/"
curl -s "https://api.tidesandcurrents.noaa.gov/api/prod/datagetter?product=predictions&datum=MLLW&interval=hilo&station=8575229&date=today&range=24&units=english&time_zone=lst_ldt&format=json&application=barnaba_daily" | head -c 300; echo
curl -s -I -H 'Origin: https://x.workers.dev' "https://marine-api.open-meteo.com/v1/marine?latitude=38.33&longitude=-75.05&hourly=wave_height" | grep -i "access-control"
curl -s -I -H 'Origin: https://x.workers.dev' "https://api.weather.gov/zones/marine/ANZ531/forecast" -H "$UA" | grep -i "access-control"
