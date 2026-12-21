// electron-builder afterPack hook.
//
// On Windows, electron-builder stamps the app .exe with its icon and version
// info using rcedit. When building the Windows installers from Linux/macOS
// that needs Wine; instead we turn that step off (see build-windows.js) and
// write the same resources here with resedit, which is pure JavaScript.
const path = require('path');
const fs = require('fs');

module.exports = async function afterPack(context) {
  if (context.electronPlatformName !== 'win32' || process.platform === 'win32') return;

  const { NtExecutable, NtExecutableResource, Data, Resource } = await import('resedit');
  const { appInfo } = context.packager;
  const exePath = path.join(context.appOutDir, `${appInfo.productFilename}.exe`);
  const iconPath = path.join(context.packager.info.projectDir, 'build', 'icon.ico');

  const exe = NtExecutable.from(fs.readFileSync(exePath));
  const res = NtExecutableResource.from(exe);
  const LANG = 1033;
  const CODEPAGE = 1200;

  const iconFile = Data.IconFile.from(fs.readFileSync(iconPath));
  Resource.IconGroupEntry.replaceIconsForResource(
    res.entries,
    1,
    LANG,
    iconFile.icons.map((i) => i.data)
  );

  const [vi] = Resource.VersionInfo.fromEntries(res.entries);
  const [maj, min, patch] = appInfo.version.split('.').map((n) => parseInt(n, 10) || 0);
  vi.setFileVersion(maj, min, patch, 0, LANG);
  vi.setProductVersion(maj, min, patch, 0, LANG);
  vi.setStringValues(
    { lang: LANG, codepage: CODEPAGE },
    {
      FileDescription: appInfo.productName,
      ProductName: appInfo.productName,
      InternalName: appInfo.productName,
      OriginalFilename: `${appInfo.productFilename}.exe`,
      CompanyName: appInfo.companyName || '',
      LegalCopyright: appInfo.copyright,
      FileVersion: appInfo.version,
      ProductVersion: appInfo.version
    }
  );
  vi.outputToResourceEntries(res.entries);

  res.outputResource(exe);
  fs.writeFileSync(exePath, Buffer.from(exe.generate()));
  console.log(`  • stamped icon and version info  file=${path.basename(exePath)}`);
};
