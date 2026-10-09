import { spawnSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';

const packageName = 'ph.edu.um.manoktek';
const deviceArgs = process.env.ANDROID_SERIAL ? ['-s', process.env.ANDROID_SERIAL] : ['-e'];
const executable = process.platform === 'win32' ? 'adb.exe' : 'adb';

function adb(args, allowFailure = false) {
  const result = spawnSync(executable, [...deviceArgs, ...args], {
    encoding: 'utf8',
    timeout: 180_000,
  });
  if (!allowFailure && (result.error || result.status !== 0)) {
    throw new Error(result.error?.message ?? `${args[0]} failed: ${result.stdout}${result.stderr}`);
  }
  return result.stdout?.trim() ?? '';
}

async function main() {
  const apk = process.argv[2] ?? 'build/manoktek.apk';
  console.log(`Installing ${apk} on the test emulator.`);
  adb(['install', '-r', apk]);
  adb(['shell', 'am', 'force-stop', packageName]);
  adb(['logcat', '-c']);
  console.log(adb(['shell', 'am', 'start', '-W', '-n', `${packageName}/.MainActivity`]));

  let failure = null;
  // Release JavaScript can crash after Android reports a successful Activity launch.
  // Watch the process for 45 seconds rather than treating am start as a test pass.
  for (let attempt = 0; attempt < 15; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 3000));
    if (!adb(['shell', 'pidof', packageName], true)) {
      failure = 'The application stopped during startup.';
      break;
    }
  }
  const logs = adb(['logcat', '-d', '-v', 'threadtime', '-s', 'AndroidRuntime:E', 'ReactNativeJS:E']);
  await mkdir('build', { recursive: true });
  await writeFile('build/apk-launch.log', logs);
  if (failure || /FATAL EXCEPTION|Cannot find native module|JavascriptException/.test(logs)) {
    console.error(logs);
    throw new Error(failure ?? 'The APK logged a fatal startup error.');
  }
  const activity = adb(['shell', 'dumpsys', 'activity', 'activities']);
  if (!activity.split('\n').some((line) => /mResumedActivity|topResumedActivity/.test(line) && line.includes(packageName))) {
    throw new Error('ManokTek did not remain in the foreground after launch.');
  }
  console.log('PASS: standalone APK remained open for 45 seconds without a startup crash.');
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
