const path = require('node:path');
module.exports = {
  appId: 'com.vvfly.somnusnext',
  productName: 'Somnus',
  executableName: 'Somnus',
  npmRebuild: false,
  publish: null,
  compression: 'maximum',
  win: {
    target: [{ target: 'nsis', arch: ['x64'] }],
    icon: path.join(__dirname, 'brand', 'somnus.ico'),
    signAndEditExecutable: false,
    artifactName: 'Somnus-Setup-${version}-windows-${arch}.${ext}',
  },
  nsis: {
    oneClick: false,
    perMachine: false,
    allowElevation: false,
    allowToChangeInstallationDirectory: true,
    deleteAppDataOnUninstall: false,
    shortcutName: 'Somnus',
    include: path.join(__dirname, 'nsis', 'next-beta.nsh'),
  },
};
