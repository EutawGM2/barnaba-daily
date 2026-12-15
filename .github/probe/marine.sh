set +e
UA='User-Agent: barnaba-daily-probe'
echo "== prediction stations near Annapolis/Severn/Magothy/Kent Island"
curl -s 'https://api.tidesandcurrents.noaa.gov/mdapi/prod/webapi/stations.json?type=tidepredictions' | python3 -c "
import json,sys
d=json.load(sys.stdin)['stations']
for s in d:
  la,lo=float(s['lat']),float(s['lng'])
  if 38.8<la<39.25 and -76.65<lo<-76.15: print(s['id'],s['name'],la,lo,s.get('type'))
  if 38.3<la<38.8 and -75.2<lo<-75.0: print('SHORE',s['id'],s['name'],la,lo,s.get('type'))
"
for st in 8575512 8574680 8573364 8570283 8557380; do
  echo "== hilo $st"; curl -s "https://api.tidesandcurrents.noaa.gov/api/prod/datagetter?product=predictions&datum=MLLW&interval=hilo&station=$st&date=today&range=48&units=english&time_zone=lst_ldt&format=json&application=barnaba_daily" | head -c 300; echo
  echo "== wt $st"; curl -s "https://api.tidesandcurrents.noaa.gov/api/prod/datagetter?product=water_temperature&date=latest&station=$st&units=english&time_zone=lst_ldt&format=json&application=barnaba_daily" | head -c 200; echo
done
for p in "39.01,-76.39" "38.95,-76.38" "38.33,-75.05" "38.72,-75.06"; do
  la=${p%,*}; lo=${p#*,}
  echo "== marine $p"; curl -s "https://marine-api.open-meteo.com/v1/marine?latitude=$la&longitude=$lo&hourly=wave_height,wave_period,wave_direction,sea_surface_temperature&length_unit=imperial&forecast_days=2&timezone=America%2FNew_York" | head -c 500; echo
done
for z in ANZ530 ANZ531 ANZ532 ANZ538 ANZ540 ANZ650 ANZ455 ANZ454; do
  echo "== zone $z"; curl -s -H "$UA" "https://api.weather.gov/zones/marine/$z" | python3 -c "import json,sys; d=json.load(sys.stdin); print(d.get('properties',{}).get('name'), d.get('status'))"
  echo "== zone fc $z"; curl -s -H "$UA" "https://api.weather.gov/zones/marine/$z/forecast" | head -c 700; echo
done
echo "== alerts zone"; curl -s -H "$UA" "https://api.weather.gov/alerts/active?zone=ANZ531,ANZ532" | python3 -c "import json,sys; d=json.load(sys.stdin); print([f['properties']['event'] for f in d.get('features',[])], d.get('title'))"
echo "== soil"; curl -s "https://api.open-meteo.com/v1/forecast?latitude=39.07&longitude=-76.55&hourly=soil_temperature_6cm,soil_moisture_1_to_3cm&daily=et0_fao_evapotranspiration&forecast_days=1&temperature_unit=fahrenheit" | head -c 400; echo
echo "== nws text product CWF/OFF"; curl -s -H "$UA" "https://api.weather.gov/products/types/CWF/locations/LWX" | head -c 500; echo
