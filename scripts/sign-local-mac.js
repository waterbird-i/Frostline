'use strict';
const path = require('node:path');
const { execFileSync } = require('node:child_process');

// 固定使用临时签名，避免构建工具把「-」匹配到钥匙串中的其他证书。
module.exports = ({ electronPlatformName, appOutDir, packager }) => {
  if (electronPlatformName !== 'darwin') return;
  const app = path.join(appOutDir, packager.appInfo.productFilename + '.app');
  execFileSync('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', '--timestamp=none', app], { stdio: 'inherit' });
  execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', app], { stdio: 'inherit' });
};
