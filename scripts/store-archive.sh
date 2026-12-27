#!/bin/bash
set -euo pipefail
project=(ios/*.xcodeproj)
scheme="$(basename "${project[0]}" .xcodeproj)"
workspace=(ios/*.xcworkspace)
# Limit the manual signing settings to the application, never to the Pods targets.
node scripts/store-target.cjs "${project[0]}"
python3 - <<'PY'
import os,plistlib
with open(os.environ['RUNNER_TEMP']+'/ExportOptions.plist','wb') as f:
    plistlib.dump(dict(method='app-store-connect',destination='export',signingStyle='manual',
        signingCertificate='Apple Distribution',teamID=os.environ['APPLE_TEAM_ID'],
        manageAppVersionAndBuildNumber=False,
        provisioningProfiles={'com.jaysunward.watermarkcamera':os.environ['PROFILE_UUID']}),f)
PY
export NODE_ENV=production
archive="$RUNNER_TEMP/Sunward.xcarchive"
xcodebuild -workspace "${workspace[0]}" -scheme "$scheme" -configuration Release \
  -destination 'generic/platform=iOS' -archivePath "$archive" \
  COMPILER_INDEX_STORE_ENABLE=NO -quiet archive
xcodebuild -exportArchive -archivePath "$archive" -exportPath "$RUNNER_TEMP/Export" \
  -exportOptionsPlist "$RUNNER_TEMP/ExportOptions.plist" -quiet
ipa=("$RUNNER_TEMP"/Export/*.ipa)
test "${#ipa[@]}" = 1
cp "${ipa[0]}" "$RUNNER_TEMP/Sunward.ipa"
unzip -q "$RUNNER_TEMP/Sunward.ipa" -d "$RUNNER_TEMP/check"
apps=("$RUNNER_TEMP"/check/Payload/*.app)
app="${apps[0]}"
codesign --verify --strict --deep "$app"
test "$(plutil -extract CFBundleIdentifier raw "$app/Info.plist")" = 'com.jaysunward.watermarkcamera'
test "$(plutil -extract CFBundleDisplayName raw "$app/Info.plist")" = 'Sunward记事本'
for value in "$EXPO_PUBLIC_TEAM_URL" "$EXPO_PUBLIC_GALLERY_URL" 'X-Sunward-Session'; do
  LC_ALL=C grep -aFq "$value" "$app/main.jsbundle"
done
plutil -extract CFBundleShortVersionString raw "$app/Info.plist"
plutil -extract CFBundleVersion raw "$app/Info.plist"
