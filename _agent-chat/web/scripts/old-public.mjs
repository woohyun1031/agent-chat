// 옛 화면(바꿔 끼우기 전 public/ — index.html · app.js · style.css)을 git 에서 꺼내 .dev/old-public 에 둔다.
// ③ 교체 뒤에도 골든(golden-old · golden-local)과 옛 화면 서버(was --as old)가 같은 기준으로 돈다.
// OLD_REF = 옛 화면이 마지막으로 있던 커밋. 옛 화면은 더 고치지 않으므로 바뀌지 않는다
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const OLD_REF = '51dccf3';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.join(HERE, '..', '..', '..');
export const OLD_DIR = path.join(HERE, '..', '.dev', 'old-public');
const FILES = ['index.html', 'app.js', 'style.css'];

export function ensureOldPublic() {
  const stamp = path.join(OLD_DIR, '.ref');
  if (fs.existsSync(stamp) && fs.readFileSync(stamp, 'utf8') === OLD_REF) return OLD_DIR;
  fs.mkdirSync(OLD_DIR, { recursive: true });
  for (const f of FILES) {
    const body = execFileSync('git', ['-C', REPO, 'show', `${OLD_REF}:_agent-chat/public/${f}`], { maxBuffer: 16 * 1024 * 1024 });
    fs.writeFileSync(path.join(OLD_DIR, f), body);
  }
  fs.writeFileSync(stamp, OLD_REF);
  return OLD_DIR;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(`OLD-PUBLIC ${OLD_REF} → ${path.relative(process.cwd(), ensureOldPublic())}`);
}
