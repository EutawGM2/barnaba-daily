for u in https://mdta.maryland.gov/Bay_Bridge/Bay_Bridge_Home.html https://healthybeaches.maryland.gov/ https://mdta.maryland.gov/ https://mde.maryland.gov/programs/water/Beaches/Pages/index.aspx https://marylandhealthybeaches.com/; do
  echo "$u -> $(curl -s -o /dev/null -L -w '%{http_code} %{url_effective}' -A 'Mozilla/5.0' "$u")"
done
