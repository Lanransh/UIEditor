import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, copyFile, writeFile, rm } from 'node:fs/promises';
import { resolve, join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';

test('BuildAndRun reuses a successful install until the lock changes or a package disappears', { skip: process.platform !== 'win32' }, async () => {
  const workspace = resolve(import.meta.dirname, '../..');
  const results = join(workspace, 'Editor/test-results');
  await mkdir(results, { recursive: true });
  const fixture = await mkdtemp(join(results, 'build-cache-'));
  const editor = join(fixture, 'Editor');
  try {
    await mkdir(join(editor, 'scripts'), { recursive: true });
    await copyFile(join(workspace, 'BuildAndRun.bat'), join(fixture, 'BuildAndRun.bat'));
    await copyFile(join(workspace, 'Editor/scripts/dependency-cache.mjs'), join(editor, 'scripts/dependency-cache.mjs'));
    await writeFile(join(editor, 'package.json'), '{}');
    await writeFile(join(editor, 'package-lock.json'), '{}');
    await writeFile(join(editor, 'npm.cmd'), [
      '@echo off', 'if not "%1"=="ci" exit /b 0',
      'if not exist node_modules\\electron mkdir node_modules\\electron',
      'echo {"packages":{"node_modules/electron":{}}}>node_modules\\.package-lock.json',
      'echo {}>node_modules\\electron\\package.json',
      'echo // stub>node_modules\\electron\\install.js', 'exit /b 0',
    ].join('\r\n'));
    await writeFile(join(fixture, 'Run.bat'), '@exit /b 0\r\n');
    const build = () => {
      const result = spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/c', 'BuildAndRun.bat'],
        { cwd: fixture, input: '\r\n', encoding: 'utf8', windowsHide: true, timeout: 10000 });
      assert.ifError(result.error);
      assert.equal(result.status, 0, result.stdout + result.stderr);
      return result.stdout;
    };
    assert.match(build(), /Installing dependencies/);
    assert.match(build(), /Reusing installed dependencies/);
    await writeFile(join(editor, 'package-lock.json'), '{"lockfileVersion":3}');
    assert.match(build(), /Installing dependencies/);
    await rm(join(editor, 'node_modules/electron/package.json'));
    assert.match(build(), /Installing dependencies/);
  } finally {
    assert.equal(dirname(fixture), results);
    await rm(fixture, { recursive: true, force: true });
  }
});

test('BuildAndRun stops after npm ci returns a negative Windows error code', { skip: process.platform !== 'win32' }, async () => {
  const workspace = resolve(import.meta.dirname, '../..');
  const results = join(workspace, 'Editor/test-results');
  await mkdir(results, { recursive: true });
  const fixture = await mkdtemp(join(results, 'build-failure-'));
  try {
    await mkdir(join(fixture, 'Editor'));
    const bin = join(fixture, 'bin');
    await mkdir(bin);
    await copyFile(join(workspace, 'BuildAndRun.bat'), join(fixture, 'BuildAndRun.bat'));
    await writeFile(join(bin, 'npm.cmd'), '@echo off\r\nexit /b -4048\r\n');
    await writeFile(join(bin, 'node.cmd'), '@echo off\r\necho Unexpected node invocation\r\nexit /b 0\r\n');
    const env = { ...process.env, PATH: bin + ';' + process.env.PATH };
    const result = spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/c', 'BuildAndRun.bat'], { cwd: fixture, env, input: '\r\n', encoding: 'utf8', windowsHide: true, timeout: 10000 });
    assert.ifError(result.error);
    assert.equal(result.status, 1);
    assert.match(result.stdout, /Installing dependencies/);
    assert.match(result.stdout, /Build failed/);
    assert.doesNotMatch(result.stdout, /Preparing Electron runtime|Unexpected node invocation/);
  } finally {
    assert.equal(dirname(fixture), results);
    await rm(fixture, { recursive: true, force: true });
  }
});
