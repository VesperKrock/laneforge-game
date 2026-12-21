import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, lstatSync, existsSync } from 'node:fs';
import { resolve, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

// This explicit public allowlist is reviewed with the Owner before staging.
const publicFiles = [
  '.gitignore', '.nvmrc', '.github/workflows/deploy-pages.yml', 'README.md',
  'docs/GAME_DESIGN.md', 'docs/UNITS.md', 'docs/SPELL_CARDS.md',
  'docs/DECISIONS.md', 'docs/ROADMAP.md', 'docs/R0B_REVIEW.md',
  'index.html', 'package.json', 'package-lock.json', 'tsconfig.json',
  'vite.config.ts', 'playwright.config.ts', 'src/main.ts', 'src/style.css',
  'src/game/Battle.ts', 'src/game/BattleScene.ts', 'src/game/CombatVFX.ts',
  'src/game/WeaponCatalog.ts', 'src/game/UnitBuild.ts',
  'src/game/WeaponVisual.ts', 'src/game/WorkshopScene.ts',
  'src/game/Appearance.ts', 'src/game/CharacterVisual.ts',
  'src/game/Full72Cards.ts', 'src/game/Full72Combat.ts', 'src/game/Full72Army.ts',
  'tests/modular.spec.ts', 'docs/R2A_REVIEW.md',
  'scripts/security-gate.mjs', 'tests/smoke.spec.ts',
];
// R2W3: exactly 27 Owner-supplied PNGs. Changes to bytes require a separate review.
const publicAssets = [
  { path: 'src/assets/visuals/Actor1_1.png', stem: 'Actor1_1', bytes: 19601, width: 576, height: 384, sha256: '0081f2fb57d53d9719951680876d05116c387d05d3806c83a62acfb07d1db86e' },
  { path: 'src/assets/visuals/ShortSword1.png', stem: 'ShortSword1', bytes: 1749, width: 288, height: 64, sha256: 'fa7079aa8fe50569fb14cf4147515f45b0d78946cc87a2bdd46111a1ec350fbe' },
  { path: 'src/assets/visuals/Axe1.png', stem: 'Axe1', bytes: 2017, width: 288, height: 64, sha256: 'fb0f6093587573f5310c92162a0afdfa30bb4d587bd59b1f822b82a973721150' },
  { path: 'src/assets/visuals/Spear1.png', stem: 'Spear1', bytes: 731, width: 288, height: 64, sha256: '05816bbc1b07fbb6a8e7c38d2550d90e2d661c94ff1a6a87f3d825dd150c5268' },
  { path: 'src/assets/visuals/elemental_hammer_1.png', stem: 'elemental_hammer_1', bytes: 5629, width: 288, height: 64, sha256: '2ee7f9d24de5dff80c3dddc38dddddd63e37a7b1666ca388c0f26cd1e5fe6580' },
  { path: 'src/assets/visuals/Actor2_1.png', stem: 'Actor2_1', bytes: 20493, width: 576, height: 384, sha256: '109e39616ffc110f88c413d08e2a16a6f74822ba2b3007ff77be186c2de04429' },
  { path: 'src/assets/visuals/Actor2_4.png', stem: 'Actor2_4', bytes: 21373, width: 576, height: 384, sha256: '0b3ba639218969bd69168a0833e826d6853b8f64de5d1ff80ce342a256a7fed9' },
  { path: 'src/assets/visuals/Actor2_7.png', stem: 'Actor2_7', bytes: 18621, width: 576, height: 384, sha256: 'e9107ab7ef7e6913272cca956723769912f46390f5082c9736632960746bfcd7' },
  { path: 'src/assets/visuals/Actor3_6.png', stem: 'Actor3_6', bytes: 16699, width: 576, height: 384, sha256: '62ab240be0951aeec6d32cc739a602aea15458e94047c7e2001126733e01d51d' },
  { path: 'src/assets/visuals/Blades1.png', stem: 'Blades1', bytes: 18163, width: 288, height: 64, sha256: '231c2310622ea8beee512ba3cc2e8dbf59c7caf17be81a9f7cad9a747651b349' },
  { path: 'src/assets/visuals/Spear2.png', stem: 'Spear2', bytes: 1371, width: 288, height: 64, sha256: 'c74b0676784307becf0dfff2bb593c24fef272a35fa677ec819b72df93d5c11e' },
  { path: 'src/assets/visuals/Blades7.png', stem: 'Blades7', bytes: 17978, width: 288, height: 64, sha256: 'f3ba4c6a939ba12bb4d178e4c2cb908e2cea048a884a83e6d11dc8426754fc2b' },
  { path: 'src/assets/visuals/elemental_mace_1.png', stem: 'elemental_mace_1', bytes: 4749, width: 288, height: 64, sha256: '71f358a06af7a6a0429e5c1079beed0715e3dcf14f37227b680932b62f598903' },
  { path: 'src/assets/visuals/Scepter10.png', stem: 'Scepter10', bytes: 1806, width: 288, height: 64, sha256: '2efb9795a8e1637db16016a9a9f2eb136d9f8588d1aba6f315c78e50556f0aa6' },
  { path: 'src/assets/visuals/ShortSword4.png', stem: 'ShortSword4', bytes: 1735, width: 288, height: 64, sha256: '231ff04f695dad9a3d857ab8008e287203ea9fda54a02686836e3a11d8279780' },
  { path: 'src/assets/visuals/ExSword2.png', stem: 'ExSword2', bytes: 18914, width: 288, height: 64, sha256: 'fa1831792fd18c356f515ada1b0afc0db5f9d8fad7d315f61ba6963e772bb50b' },
  { path: 'src/assets/visuals/Katana4.png', stem: 'Katana4', bytes: 18916, width: 288, height: 64, sha256: '9b2c809b0636118569924fa303183ff628d10b2758e3421f6063e479479737a0' },
  { path: 'src/assets/visuals/Axe4.png', stem: 'Axe4', bytes: 1755, width: 288, height: 64, sha256: 'df448040229596d152b14352fa9514ea9e1a912e7fd4d067dcb5c8fccaaab9fd' },
  { path: 'src/assets/visuals/Greatsword10.png', stem: 'Greatsword10', bytes: 2057, width: 288, height: 64, sha256: '4017757546cbeba33e6e0ff0ec8843e4c39c76e29fb49437a624dcb3ada85770' },
  { path: 'src/assets/visuals/Greatsword3.png', stem: 'Greatsword3', bytes: 1922, width: 288, height: 64, sha256: '7bdb52480817cdcae6f05c5861088214ea31cd7a7b9e5413ceb46d603f11770c' },
  { path: 'src/assets/visuals/Lance6.png', stem: 'Lance6', bytes: 18291, width: 288, height: 64, sha256: '695c77a3928bb143a89de033d738fbcf8301e4c75adffdcc1040b847bdd9e948' },
  { path: 'src/assets/visuals/Spear9.png', stem: 'Spear9', bytes: 990, width: 288, height: 64, sha256: '71671af53d5582e5ef3ca67832b785b3a20244afb95d31fc26db991f1e8e5ebd' },
  { path: 'src/assets/visuals/elemental_mace_10.png', stem: 'elemental_mace_10', bytes: 4996, width: 288, height: 64, sha256: '21b69757b831cc148c1b65ee31e8e50f468b7c1535da65cac9a6fec438aa34b4' },
  { path: 'src/assets/visuals/elemental_mace_5.png', stem: 'elemental_mace_5', bytes: 4467, width: 288, height: 64, sha256: '24540cf0934cc867d6a7f54b85d67db2d28c8175577ae7f1e650baba03ae88a3' },
  { path: 'src/assets/visuals/ExSword4.png', stem: 'ExSword4', bytes: 19238, width: 288, height: 64, sha256: '1ce04c708db6529d2c3b9bf9173acc7a78170cd47f6977f48e3d22cf193619df' },
  { path: 'src/assets/visuals/ExSword6.png', stem: 'ExSword6', bytes: 18957, width: 288, height: 64, sha256: 'c7bcfea4aa402f4c8cefe1376cc96d267983b04cc16a8fba8bb5c81e426182ef' },
  { path: 'src/assets/visuals/Katana6.png', stem: 'Katana6', bytes: 19219, width: 288, height: 64, sha256: 'e198d5113af861ff105c226ee34a946dd0641148608da959075c8d0b9e5cdbb6' },
  // R3 Visual V2: three Owner-supplied illustrations resized for the local library.
  { path: 'src/assets/cards/card-040-chan-dong.png', stem: 'card-040-chan-dong', bytes: 455705, width: 448, height: 448, sha256: 'fbf1824a78fdeb6779136d52eabe748ed2cd48981a95b6e183a181b57fee67bc' },
  { path: 'src/assets/cards/card-041-hap-huyet.png', stem: 'card-041-hap-huyet', bytes: 390597, width: 448, height: 448, sha256: '84756901319281a6cb8d6313a4007fdb4bb1593487e9215df85de06f1da7d3e5' },
  { path: 'src/assets/cards/card-057-tai-tao.png', stem: 'card-057-tai-tao', bytes: 418609, width: 448, height: 448, sha256: 'df04f2a1458a0b8de08f27fcccb111a832bb118deb7719fc8fd4c87b24ce50dc' },
  // R3 Visual Batch A: five Owner-supplied elemental illustrations.
  { path: 'src/assets/cards/card-020-yem-phep-lua.png', stem: 'card-020-yem-phep-lua', bytes: 424681, width: 448, height: 448, sha256: '5fb6dbfb27fb0c9d02cf6d381b328279e8b34b2bb96f104d4c5afa7e86c844e2' },
  { path: 'src/assets/cards/card-021-yem-phep-bang.png', stem: 'card-021-yem-phep-bang', bytes: 387797, width: 448, height: 448, sha256: '9ab4d8ba734358f1654f61d1f810f29d1ff47aef160dda4da8106464cf4dbbb6' },
  { path: 'src/assets/cards/card-022-yem-phep-dien.png', stem: 'card-022-yem-phep-dien', bytes: 398879, width: 448, height: 448, sha256: '0cf435b41d2bd337231db6e79772718f23c06059846eea019917c269016d66a7' },
  { path: 'src/assets/cards/card-023-yem-phep-anh-sang.png', stem: 'card-023-yem-phep-anh-sang', bytes: 414836, width: 448, height: 448, sha256: '84a2e5e219f36130059c393db5df08a2de8015cca5226514deaf09b4208f30d8' },
  { path: 'src/assets/cards/card-024-yem-phep-bong-toi.png', stem: 'card-024-yem-phep-bong-toi', bytes: 387641, width: 448, height: 448, sha256: '9aebc86e7243cdf7007412817c9543691ba0237bbfe7799ffd187ebe7617ce0e' },
  // R3 Visual Batch B: five Owner-supplied armor resistance illustrations.
  { path: 'src/assets/cards/card-048-khang-phep-lua-giap.png', stem: 'card-048-khang-phep-lua-giap', bytes: 492493, width: 448, height: 448, sha256: '40c9efc368854b1fca7b64b7053ca9233c62eec1037d45d2ec623bc05738f234' },
  { path: 'src/assets/cards/card-049-khang-phep-bang-giap.png', stem: 'card-049-khang-phep-bang-giap', bytes: 492133, width: 448, height: 448, sha256: '81c88d7e749e0ed7041b809cfcba7747b8e5785dfa017e4d60003776ffe51fc5' },
  { path: 'src/assets/cards/card-050-khang-phep-dien-giap.png', stem: 'card-050-khang-phep-dien-giap', bytes: 491854, width: 448, height: 448, sha256: 'e27d5ea9bb21f9c8b234947bc33680ec936350316f0a9490b739ffd1e4f5da59' },
  { path: 'src/assets/cards/card-051-khang-phep-anh-sang-giap.png', stem: 'card-051-khang-phep-anh-sang-giap', bytes: 469658, width: 448, height: 448, sha256: 'df6672439c060d62c585b3b60603a78068d214e8f533b776ae4264204539fdcc' },
  { path: 'src/assets/cards/card-052-khang-phep-bong-toi-giap.png', stem: 'card-052-khang-phep-bong-toi-giap', bytes: 505891, width: 448, height: 448, sha256: '1a157cfcef93977be845f18d6bf9749c9926da5df881311a5ad01677c97e680c' },
  // R3 Visual Batch C: exact card artwork bytes and digests.
  { path: 'src/assets/cards/card-060-khang-phep-lua-phu-kien.png', stem: 'card-060-khang-phep-lua-phu-kien', bytes: 481048, width: 448, height: 448, sha256: '0c3e555194588be2303c14bd56cdf9f670ab00e3c9fb79289f3756e4f530bf32' },
  { path: 'src/assets/cards/card-061-khang-phep-bang-phu-kien.png', stem: 'card-061-khang-phep-bang-phu-kien', bytes: 493505, width: 448, height: 448, sha256: '268c6d44cfbb0d4a03d08cc45e1885dfa4298ddc5d06dfabdc37cb5e08571fd5' },
  { path: 'src/assets/cards/card-062-khang-phep-dien-phu-kien.png', stem: 'card-062-khang-phep-dien-phu-kien', bytes: 440945, width: 448, height: 448, sha256: 'aeca63277df6c02f85bab5b0920b1db89e42fec3fbe4f6f9a7560330e0a8879d' },
  { path: 'src/assets/cards/card-063-khang-phep-anh-sang-phu-kien.png', stem: 'card-063-khang-phep-anh-sang-phu-kien', bytes: 448057, width: 448, height: 448, sha256: '7488ea73e3a9fa8f988be67ba5b89d5e4eb8d6e49dde0f73edfad058f3ac3c77' },
  { path: 'src/assets/cards/card-064-khang-phep-bong-toi-phu-kien.png', stem: 'card-064-khang-phep-bong-toi-phu-kien', bytes: 493463, width: 448, height: 448, sha256: '9d5f6ba25b5ca36523600ee89a2f5fffa03f1c4484abe166fe9baa209a166fb1' },
  { path: 'src/assets/backgrounds/laneforge-fantasy.webp', stem: 'laneforge-fantasy', format: 'webp', bytes: 24718, width: 1672, height: 941, sha256: '36f48b83fc59db9227e246e8a11485080651fec40e36bf9311866002cefbe30c' },
];
const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
process.chdir(root);
const git = (...args) => execFileSync('git', ['--no-optional-locks', ...args], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
const paths = output => output.split('\0').filter(Boolean);
const failures = [];
const fail = (file, rule) => failures.push({ file, rule }); // Never print matched values.
const privatePath = /(^|\/)(prompts|node_modules|dist|coverage|test-results|playwright-report|\.git|\.codex|\.vscode|\.idea|\.ssh|\.aws|\.azure|\.kube|secrets|credentials|private|local-data)(\/|$)|(^|\/)(\.env(?:\..*)?|\.npmrc|\.netrc|id_rsa|id_ed25519)$|credentials.*\.json$|\.(pem|p12|pfx|key|p8|crt|cer|jks|keystore|har|dump|sql|log|tmp|bak|code-workspace)$/i;
const allowed = new Set([...publicFiles, ...publicAssets.map(asset => asset.path)]);

const currentRoot = resolve(git('rev-parse', '--show-toplevel').trim());
if (currentRoot !== root) fail('.', 'Git root does not match project root');
const tracked = paths(git('ls-files', '-z'));
const staged = paths(git('diff', '--cached', '--name-only', '-z'));
const untracked = paths(git('ls-files', '--others', '--exclude-standard', '-z'));
for (const file of new Set([...tracked, ...staged, ...untracked])) {
  if (!allowed.has(file) || privatePath.test(file)) fail(file, 'Outside public allowlist or sensitive/generated path');
}
for (const file of paths(git('ls-files', '--cached', '--ignored', '--exclude-standard', '-z'))) fail(file, 'Ignored file already in index');
for (const file of git('log', '--all', '--format=', '--name-only').split(/\r?\n/).filter(Boolean)) {
  if (privatePath.test(file)) fail(file, 'Sensitive/generated path in reachable history: stop for separately approved remediation');
}

const ignoreChecks = [
  'prompts/v0/19102026/r0a-repo-root-and-design-baseline.md',
  'prompts/v0/19102026/r0b-public-pages-and-safe-bootstrap.md',
  '.env', '.env.local', '.env.production', 'credentials.json', 'id_rsa', 'id_ed25519',
  'local.pem', 'local.key', '.npmrc', '.codex/local.json', '.vscode/settings.json',
  'private/data.json', 'node_modules/example.js', 'dist/index.html', 'test-results/example.png',
];
for (const file of ignoreChecks) {
  try { git('check-ignore', '-q', '--', file); }
  catch { fail(file, 'Required ignore rule ineffective'); }
}

const patterns = [
  ['Private key block', /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/],
  ['GitHub token', /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{30,})\b/],
  ['AWS access identifier', /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/],
  ['Google API key', /\bAIza[A-Za-z0-9_-]{30,}\b/],
  ['Live payment secret', /\b(?:sk|rk)_live_[A-Za-z0-9]{16,}\b/],
  ['Hardcoded credential-like assignment', /\b(?:api[_-]?key|secret|password|access[_-]?token)\s*[:=]\s*['"][A-Za-z0-9_+/.=-]{12,}['"]/i],
  ['Personal email address', /\b[A-Z0-9._%+-]+@(?:gmail|outlook|hotmail|yahoo|icloud|student\.[A-Z0-9.-]+)\.[A-Z]{2,}\b/i],
  ['Personal home path', /(?:[A-Z]:\\Users\\|\/Users\/)[A-Za-z0-9_.-]+[\\/]/i],
];
function inspect(file, content) {
  for (const [rule, pattern] of patterns) if (pattern.test(content)) fail(file, rule);
}
for (const file of publicFiles) {
  if (!existsSync(file)) { fail(file, 'Missing allowlisted file'); continue; }
  if (!lstatSync(file).isFile() || lstatSync(file).isSymbolicLink()) { fail(file, 'Not a regular source file'); continue; }
  inspect(file, readFileSync(file, 'utf8'));
}
// Approved binary assets are validated as bytes.
function inspectAsset(file, bytes, expected) {
  const webp = expected.format === 'webp';
  const validFormat = webp
    ? bytes.length >= 30 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.readUInt32LE(4) === bytes.length - 8
      && bytes.toString('ascii', 8, 16) === 'WEBPVP8X' && bytes.readUInt32LE(16) === 10
      && bytes.readUIntLE(24, 3) + 1 === expected.width && bytes.readUIntLE(27, 3) + 1 === expected.height
    : bytes.length >= 24 && bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a'
      && bytes.toString('ascii', 12, 16) === 'IHDR'
      && bytes.readUInt32BE(16) === expected.width && bytes.readUInt32BE(20) === expected.height;
  if (!validFormat || bytes.length !== expected.bytes) fail(file, 'Approved image signature, dimensions or byte count mismatch');
  if (createHash('sha256').update(bytes).digest('hex') !== expected.sha256) fail(file, 'Approved image SHA-256 mismatch');
}
for (const asset of publicAssets) {
  if (!existsSync(asset.path)) { fail(asset.path, 'Missing allowlisted asset'); continue; }
  const info = lstatSync(asset.path);
  if (!info.isFile() || info.isSymbolicLink()) { fail(asset.path, 'Not a regular asset file'); continue; }
  inspectAsset(asset.path, readFileSync(asset.path), asset);
}
// Review the staged bytes as well: they can differ from the worktree.
for (const file of staged) {
  if (publicFiles.includes(file)) {
    try { inspect(`index:${file}`, git('show', `:${file}`)); }
    catch { fail(file, 'Staged deletion or unreadable staged content'); }
  } else {
    const asset = publicAssets.find(candidate => candidate.path === file);
    if (asset) {
      try { inspectAsset(`index:${file}`, execFileSync('git', ['--no-optional-locks', 'show', `:${file}`], { maxBuffer: 1024 * 1024 }), asset); }
      catch { fail(file, 'Staged deletion or unreadable staged asset'); }
    }
  }
}

const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'));
for (const [name, pkg] of Object.entries(lock.packages ?? {})) {
  if (!name) continue;
  if (!pkg.resolved || !pkg.integrity) { fail('package-lock.json', 'Dependency without registry resolution/integrity'); continue; }
  const url = new URL(pkg.resolved);
  if (url.protocol !== 'https:' || url.hostname !== 'registry.npmjs.org' || url.username || url.password) fail('package-lock.json', 'Non-public registry resolution or embedded URL credentials');
}
const workflow = readFileSync('.github/workflows/deploy-pages.yml', 'utf8');
const expectedActions = new Map([
  ['checkout', '3d3c42e5aac5ba805825da76410c181273ba90b1'],
  ['setup-node', '949feb2413d6458794dcd2491c4babbbce0c15c1'],
  ['configure-pages', '45bfe0192ca1faeb007ade9deae92b16b8254a0d'],
  ['upload-pages-artifact', 'fc324d3547104276b827a68afc52ff2a11cc49c9'],
  ['deploy-pages', '368f82528645a54fb793d4d04e342629a3f51346'],
]);
const uses = [...workflow.matchAll(/uses:\s*([^\s#]+)/g)].map(match => match[1]);
if (uses.length !== expectedActions.size) fail('.github/workflows/deploy-pages.yml', 'Unexpected action count');
for (const action of uses) {
  const match = /^actions\/([\w-]+)@([a-f0-9]{40})$/.exec(action);
  if (!match || expectedActions.get(match[1]) !== match[2]) fail('.github/workflows/deploy-pages.yml', 'Unverified or mutable action reference');
}
if (!/path: dist\s/.test(workflow) || !/persist-credentials: false/.test(workflow)) fail('.github/workflows/deploy-pages.yml', 'Upload path or checkout credential policy changed');

const artifacts = [];
const artifactAssetCounts = new Map(publicAssets.map(asset => [asset.path, 0]));
function walk(directory) {
  for (const name of readdirSync(directory)) {
    const absolute = resolve(directory, name);
    const info = lstatSync(absolute);
    const file = relative(root, absolute).split(sep).join('/');
    if (info.isSymbolicLink()) { fail(file, 'Symlink in artifact'); continue; }
    if (info.isDirectory()) walk(absolute);
    else {
      artifacts.push(file);
      const asset = publicAssets.find(candidate => new RegExp('^dist/assets/' + candidate.stem + '-[A-Za-z0-9_-]+\\.' + (candidate.format ?? 'png') + '$').test(file));
      if (asset) {
        inspectAsset(file, readFileSync(absolute), asset);
        artifactAssetCounts.set(asset.path, artifactAssetCounts.get(asset.path) + 1);
        continue;
      }
      if (!/^dist\/(?:index\.html|assets\/[A-Za-z0-9_-]+\.(?:js|css))$/.test(file)) fail(file, 'Unexpected artifact path');
      const content = readFileSync(absolute, 'utf8');
      inspect(file, content);
      if (/r0[ab]-(?:repo-root|public-pages)|prompts\/v0\/|sourceMappingURL=/.test(content)) fail(file, 'Internal prompt or source map reference in artifact');
    }
  }
}
if (!existsSync('dist/index.html')) fail('dist/index.html', 'Build before running security gate');
else {
  walk('dist');
  for (const asset of publicAssets) {
    if (artifactAssetCounts.get(asset.path) !== 1) fail(asset.path, 'Expected exactly one unchanged approved image in build artifacts');
  }
  const html = readFileSync('dist/index.html', 'utf8');
  const assets = [...html.matchAll(/(?:src|href)="(\/laneforge-game\/assets\/[^"?#]+)"/g)].map(match => match[1]);
  if (assets.length < 2) fail('dist/index.html', 'Missing project-subpath JS/CSS references');
  for (const asset of assets) if (!existsSync(resolve('dist', asset.slice('/laneforge-game/'.length)))) fail('dist/index.html', 'Unresolved asset reference');
}

console.log(JSON.stringify({
  status: failures.length ? 'HOLD_PUSH_SECURITY' : 'PASS_HEURISTIC',
  candidateFiles: publicFiles.length + publicAssets.length, binaryAssets: publicAssets.length, trackedFiles: tracked.length, stagedFiles: staged.length,
  trackedPrompts: tracked.filter(file => /(^|\/)prompts\//.test(file)).length,
  ignoreChecks: ignoreChecks.length, artifacts, findings: failures,
  limits: 'Allowlist, filename/content heuristics and history filenames; not an exhaustive secret/PII/history audit. No matched values are logged.',
}, null, 2));
if (failures.length) process.exitCode = 1;
