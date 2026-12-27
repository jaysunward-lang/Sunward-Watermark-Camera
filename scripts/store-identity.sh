#!/bin/bash
set -euo pipefail
umask 077
cd "$RUNNER_TEMP"
keychain="$RUNNER_TEMP/sunward.keychain-db"
pass="$(openssl rand -hex 32)"
printf '%s' "$CERT_DATA" | base64 --decode >signing.p12
printf '%s' "$PROFILE_DATA" | base64 --decode >store.mobileprovision
security cms -D -i store.mobileprovision >store.plist
python3 - <<'PY'
import datetime,os,plistlib,re
with open('store.plist','rb') as src:
    p=plistlib.load(src)
e=p['Entitlements']
team=os.environ['APPLE_TEAM_ID']
assert team in p['TeamIdentifier'] and e['application-identifier']==team+'.com.jaysunward.watermarkcamera'
assert not e.get('get-task-allow') and not p.get('ProvisionedDevices') and not p.get('ProvisionsAllDevices')
assert e.get('beta-reports-active') and 'iOS' in p['Platform']
assert p['ExpirationDate']>datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None)
assert re.fullmatch('[A-Fa-f0-9-]{36}',p['UUID'])
with open(os.environ['GITHUB_ENV'],'a') as f:
    print('PROFILE_UUID='+p['UUID'],file=f)
PY
security create-keychain -p "$pass" "$keychain"
security set-keychain-settings -lut 5400 "$keychain"
security unlock-keychain -p "$pass" "$keychain"
security import signing.p12 -P "$CERT_PASS" -A -t cert -f pkcs12 -k "$keychain" >/dev/null
security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$pass" "$keychain" >/dev/null
security list-keychains -d user -s "$keychain"
security find-identity -v -p codesigning "$keychain" | grep -q 'Apple Distribution:'
uuid="$(plutil -extract UUID raw -o - store.plist)"
dir="$HOME/Library/Developer/Xcode/UserData/Provisioning Profiles"
mkdir -p "$dir"
cp store.mobileprovision "$dir/$uuid.mobileprovision"
rm -f signing.p12 store.mobileprovision
