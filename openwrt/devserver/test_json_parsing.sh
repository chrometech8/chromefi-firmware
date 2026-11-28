#!/bin/sh
field_str() { echo "$1" | sed -n "s/.*\"$2\" *: *\"\([^\"]*\)\".*/\1/p"; }
field_num() { echo "$1" | sed -n "s/.*\"$2\" *: *\([0-9][0-9]*\).*/\1/p"; }

body='{"minutes_per_peso":60,"shared_secret":"abc123","esp32_mac":"aa:bb:cc:dd:ee:ff","esp32_ip":"10.0.0.250","portal_title":"ChromeFi PisoWifi","new_password":""}'

echo "minutes_per_peso=[$(field_num "$body" minutes_per_peso)]"
echo "shared_secret=[$(field_str "$body" shared_secret)]"
echo "esp32_mac=[$(field_str "$body" esp32_mac)]"
echo "esp32_ip=[$(field_str "$body" esp32_ip)]"
echo "portal_title=[$(field_str "$body" portal_title)]"
echo "new_password=[$(field_str "$body" new_password)]"

login_body='{"password":"admin"}'
echo "password=[$(field_str "$login_body" password)]"

voucher_body='{"action":"generate","seconds":3600,"count":3}'
echo "action=[$(field_str "$voucher_body" action)]"
echo "seconds=[$(field_num "$voucher_body" seconds)]"
echo "count=[$(field_num "$voucher_body" count)]"

redeem_body='{"code":"a1b2-c3d4"}'
echo "code=[$(field_str "$redeem_body" code | tr 'a-z' 'A-Z')]"
