#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const outPath = path.join(rootDir, 'ZenNotebookLM-GeminiNotebookEnhancedExtension.js');

const moduleOrder = [
    'src/core/utils.js',
    'src/core/state.js',
    'src/core/scroll-lock.js',
    'src/core/typography.js',
    'src/core/queue.js',
    'src/core/ui.js',
    'src/sites/notebooklm.js',
    'src/sites/gemini.js',
    'src/sites/aistudio.js',
    'src/main.js'
];

const indentBlock = (code, spaces = 4) => {
    const pad = ' '.repeat(spaces);
    return code
        .replace(/\r\n/g, '\n')
        .trimEnd()
        .split('\n')
        .map(line => (line.length > 0 ? pad + line : ''))
        .join('\n');
};

const meta = fs.readFileSync(path.join(rootDir, 'src/meta.user.js'), 'utf8').replace(/\r\n/g, '\n').trimEnd();

const bodyParts = moduleOrder.map((relPath) => {
    const absPath = path.join(rootDir, relPath);
    const content = fs.readFileSync(absPath, 'utf8');
    return `    // ==================== ${relPath} ====================\n${indentBlock(content, 4)}`;
});

const output = [
    meta,
    '',
    '// 注意：本文件由 scripts/build.mjs 从 src/ 自动合并生成，请修改 src/ 下的源码后重新运行构建。',
    '(function() {',
    "    'use strict';",
    '',
    bodyParts.join('\n\n'),
    '})(); // ==END==',
    ''
].join('\n');

fs.writeFileSync(outPath, output, 'utf8');
execFileSync(process.execPath, ['--check', outPath], { stdio: 'inherit' });
console.log(`Built ${path.basename(outPath)} (${output.split('\n').length - 1} lines) — syntax OK`);
