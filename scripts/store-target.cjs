// Run after Expo prebuild. Apply signing only to the Release application target.
const fs = require('node:fs');
const assert = require('node:assert/strict');
const path = require('node:path');
const xcode = require('xcode');
const file = path.join(process.argv[2], 'project.pbxproj');
const team = process.env.APPLE_TEAM_ID;
const profile = process.env.PROFILE_UUID;
assert.match(team, /^[A-Z0-9]{10}$/);
assert.match(profile, /^[A-F0-9-]{36}$/i);
function release(project) {
  const { firstTarget } = project.getFirstTarget();
  assert.ok(firstTarget.productType.includes('com.apple.product-type.application'));
  const ids = project.pbxXCConfigurationList()[firstTarget.buildConfigurationList].buildConfigurations;
  const configs = ids.map(item => project.pbxXCBuildConfigurationSection()[item.value]);
  const target = configs.find(c => c.name === 'Release');
  assert.ok(target);
  return target.buildSettings;
}
const project = xcode.project(file).parseSync();
const settings=release(project);
if (!process.env.SUNWARD_SETTINGS_TEST) {
  assert.equal(settings.PRODUCT_BUNDLE_IDENTIFIER?.replace(/"/g,''),'com.jaysunward.watermarkcamera');
}
Object.assign(settings,{
  CODE_SIGN_STYLE:'Manual', DEVELOPMENT_TEAM:team,
  CODE_SIGN_IDENTITY:'"Apple Distribution"',
  PROVISIONING_PROFILE_SPECIFIER:'"'+profile+'"',
  PROVISIONING_PROFILE:'"'+profile+'"',
});
fs.writeFileSync(file,project.writeSync());
const check=release(xcode.project(file).parseSync());
assert.equal(check.DEVELOPMENT_TEAM,team);
assert.equal(check.CODE_SIGN_STYLE,'Manual');
assert.equal(check.PROVISIONING_PROFILE_SPECIFIER.replace(/"/g,''),profile);
console.log('Verified application target settings');
