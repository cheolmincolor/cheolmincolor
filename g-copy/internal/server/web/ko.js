'use strict';

// ── 한국어 ──────────────────────────────────────────────────────────────
//
// The screens are written in English. In Korean mode every text that appears
// on the page is looked up here, wherever it comes from (the page, app.js, or
// a message of the engine), and swapped. Going back to English restores it.
//
// An entry with {…} is a pattern: {n} a number, {s} any words (a name, a
// path: kept as they are), {t} words that are looked up themselves. "(s)" is
// an optional s. Texts joined with " · " are looked up part by part.
//
// Names of files, folders, cards and schedules are never translated: the
// elements that hold them are listed in KO_RAW.

let lang = 'en';
const ko = () => lang === 'ko';

const KO_RAW = '.name,.path,.rn,.q-name,.what,.rp-path,.vname,.dir:not(.up),p.where,.where ul,.where li,.s-name,.s-what,.cf-dest strong,.cf-dest li:not(.more),#run-name,.rp-table td,.up-notes,.chosen,.report,.names,#btn-lang,script,style';

const KO = {
  // top bar, start screen
  'Copies only what is new, then verifies it': '새 파일만 복사하고 검증합니다', 'Copies only what is new': '새 파일만 복사합니다',
  Schedules: '예약', History: '기록', View: '보기', 'View Result': '결과 보기', Dismiss: '닫기', Close: '닫기', Cancel: '취소', Save: '저장', Edit: '편집', Delete: '삭제', Remove: '빼기', Report: '리포트', Clear: '지우기', Done: '완료', Later: '나중에', OK: '확인', Go: '이동', Create: '만들기',
  Source: '원본', Sources: '원본', Destination: '대상', Destinations: '대상', Backup: '백업', Disk: '디스크', Folder: '폴더', Disks: '디스크', Recent: '최근',
  'The drive or folder to back up': '백업할 카드, 드라이브 또는 폴더', 'NAS or DAS — several at once is fine': 'NAS나 DAS — 여러 곳에 한 번에 복사할 수 있습니다',
  'Add Source': '원본 추가', 'Add Destination': '대상 추가', 'or drop a folder here': '또는 여기에 폴더를 끌어다 놓으세요',
  'Put files in a folder named after the source': '원본 이름의 폴더를 만들어 넣기', 'Also re-check files copied earlier (slower)': '예전에 복사한 파일도 다시 검사(느림)', 'Needs verification turned on': '검증을 켜야 합니다',
  'Sync (clean up files no longer in the source)': '동기화(원본에 없는 파일 정리)', 'Verify every copied file (recommended)': '복사한 파일 모두 검증(권장)', 'xxHash64 checksum': 'xxHash64 체크섬',
  'Put them in a day folder': '촬영일 폴더에 넣기', 'Day folder': '촬영일 폴더', 'Next Day': '다음 날로', 'Free the card sooner: copy first to': '카드 먼저 빼기: 먼저 복사할 곳', 'Destination to copy to first': '먼저 복사할 대상',
  'Copies needed before a card may be formatted': '카드 포맷 전에 필요한 사본', 'verified copy': '개', 'verified copies': '개', '1 disk': '디스크 1개', '2 disks': '디스크 2개', '3 disks': '디스크 3개',
  'Files will be copied without verification.': '검증 없이 복사합니다. 사본을 원본과 비교하지 않습니다.',
  'Cancel Editing': '편집 취소', 'Save as Schedule…': '예약으로 저장…', 'Check a Backup…': '백업 검사…', 'Start Backup': '백업 시작', 'Save Changes': '변경 저장', 'Add to Queue': '대기열에 추가', 'Add to Queue Without Verify': '검증 없이 대기열에 추가', 'Start Without Verify': '검증 없이 시작', 'Click Again to Copy Without Verifying': '검증 없이 복사하려면 다시 누르세요',
  'Return': 'Return 키', 'Space': '스페이스 키', 'Esc': 'Esc 키',
  'Sync: files deleted from the source are not deleted from the destination but moved to its': '동기화: 원본에서 지운 파일은 대상에서 지우지 않고', 'folder. You see the list before anything is moved.': '폴더로 옮깁니다. 옮기기 전에 목록을 보여 줍니다.',
  'Add a source': '원본을 추가하세요', 'Add a destination': '대상을 추가하세요', 'Copies to:  {s}  and {n} more': '복사 위치:  {s}  외 {n}곳', 'Copies to:  {s}': '복사 위치:  {s}',
  'Checking size…': '크기 확인 중…', '{s} free of {s}': '{s} 남음 / {s}', '{s} free': '{s} 남음', 'from last time': '지난번 대상', 'Chosen in an earlier session. Check that it is the right place for today.': '지난번에 고른 대상입니다. 오늘 쓸 곳이 맞는지 확인하세요.',
  'The source holds {s}. Files already on this destination are not copied again, so it may still fit.': '원본 크기는 {s}입니다. 이미 있는 파일은 다시 복사하지 않으므로 들어갈 수도 있습니다.',
  'Editing queued backup {n} ({s}). Change the folders or options, then Save Changes.': '대기 중인 백업 {n}번({s})을 편집하고 있습니다. 폴더나 옵션을 바꾼 뒤 "변경 저장"을 누르세요.',
  'The backup you were editing is no longer in the queue (it has started, or was removed). Your changes were not saved — Add to Queue adds them as a new backup.': '편집하던 백업이 대기열에 없습니다(시작했거나 뺐습니다). 변경은 저장되지 않았습니다 — "대기열에 추가"를 누르면 새 백업으로 넣습니다.',
  'Add as Source': '원본으로 추가', 'Add to Queue with the Same Destinations': '같은 대상으로 대기열에 추가',
  'Eject {s}': '{s} 추출', 'Eject': '추출', 'Remove {s} from the queue': '{s} 대기열에서 빼기', 'Remove {s} from the history': '{s} 기록에서 빼기', 'Remove {s}': '{s} 빼기', 'Progress on {s}': '{s} 진행', 'Progress': '진행', 'Backup progress': '백업 진행', '{s} used': '{s} 사용량', 'Download progress': '다운로드 진행',
  // ejecting
  'Ejecting {s}…': '{s} 추출 중…', 'Ejected': '추출됨', '{s} was ejected.': '{s} 추출했습니다.', 'You can unplug it now.': '이제 뽑아도 됩니다.', 'Its last backup is not complete — keep the card until it has been backed up.': '마지막 백업이 끝나지 않았습니다 — 백업할 때까지 카드를 보관하세요.', 'Press Eject again to eject it anyway.': '그래도 꺼내려면 추출을 다시 누르세요.', 'Could not eject {s}.': '{s} 추출하지 못했습니다.',
  'All {n} files are on {n} destination(s), verified.': '파일 {n}개가 모두 대상 {n}곳에 검증되어 있습니다.', 'All {n} files are verified on {n} destination(s).': '파일 {n}개가 모두 대상 {n}곳에 검증되어 있습니다.', 'All {n} file(s) {s} on {n} destination(s), verified.': '파일 {n}개가 모두 대상 {2}곳에 검증되어 있습니다.',
  'All {n} files are verified on {s}; the other copies are still being made.': '파일 {n}개가 모두 {s}에 검증되어 있고, 나머지 사본은 만드는 중입니다.',
  '{s} is not fully backed up: {t}.': '{s} 백업이 덜 되었습니다: {t}.', 'its last backup was cancelled': '마지막 백업을 취소했습니다', 'its last backup could not run': '마지막 백업을 실행하지 못했습니다', 'its last backup is missing files on {s}': '마지막 백업에서 {s}에 빠진 파일이 있습니다', 'its last backup had problems': '마지막 백업에 문제가 있었습니다', 'its last backup found no files on it': '마지막 백업에서 파일을 찾지 못했습니다', 'its last backup was copied without verification': '마지막 백업을 검증 없이 복사했습니다', '{n} of its files are not verified on {s}': '파일 {n}개가 {s}에 검증되지 않았습니다',
  '{s} is in use by {t}.': '{s} 사용 중: {t}.', 'the backup that is running': '진행 중인 백업', 'Eject it when the backup has finished.': '백업이 끝나면 추출하세요.', 'the check of a backup on it': '백업 검사', 'Eject it when the check has finished.': '검사가 끝나면 추출하세요.', 'a backup waiting in the queue ({s})': '대기 중인 백업({s})', 'Remove that backup from the queue first, or eject the disk after it has run.': '먼저 그 백업을 대기열에서 빼거나, 끝난 뒤에 추출하세요.',
  '{s} could not be ejected because another app is using it. Close files and Finder windows on it, then try again.': '다른 앱이 쓰고 있어 {s} 추출하지 못했습니다. 그 디스크의 파일과 Finder 창을 닫고 다시 시도하세요.', '{s} could not be ejected ({s}). Try again, or eject it in the Finder.': '{s} 추출하지 못했습니다({s}). 다시 시도하거나 Finder에서 추출하세요.', '{s} could not be ejected. Try again, or eject it in the Finder.': '{s} 추출하지 못했습니다. 다시 시도하거나 Finder에서 추출하세요.',
  'This folder is not on a disk that can be ejected.': '이 폴더는 추출할 수 있는 디스크에 있지 않습니다.', 'Ejecting is not available on this system.': '이 시스템에서는 추출할 수 없습니다.',
  // running
  Preparing: '준비 중', Copied: '복사됨', Speed: '속도', 'Time left': '남은 시간', 'Until the card is free': '카드를 뺄 때까지', Files: '파일', Steps: '단계', Scan: '읽기', Compare: '비교', Copy: '복사', 'Copy & verify': '복사와 검증',
  'Add Another Backup': '다른 백업 추가', 'Set up another backup. It waits in the queue and starts when this one has finished.': '다른 백업을 준비합니다. 대기열에서 기다렸다가 이 백업이 끝나면 시작합니다.', 'Set up the next card. It starts at once: this backup goes on in the background.': '다음 카드를 준비합니다. 바로 시작하고, 이 백업은 뒤에서 계속됩니다.',
  Pause: '일시정지', Resume: '계속', 'Really cancel?': '정말 취소할까요?',
  'Reading the source': '원본을 읽는 중', 'Comparing with the destinations': '대상과 비교하는 중', 'Copying (not verifying)': '복사 중(검증하지 않음)', 'Copying and verifying': '복사하고 검증하는 중', 'Copying the card to {s} and verifying': '카드를 {s}에 복사하고 검증하는 중', 'The card is free. Copying from {s} to {s}': '카드는 다 썼습니다. {s}에서 {s}로 복사하는 중', 'The card is free. Waiting for another backup to finish copying': '카드는 다 썼습니다. 다른 백업의 복사가 끝나기를 기다리는 중',
  Paused: '일시정지됨', '{s} found': '{s} 찾음', '{n} skipped': '{n}개 건너뜀', '{n} re-checked': '{n}개 다시 검사', '{n} failed': '{n}개 실패', '{n} copied': '{n}개 복사', '{n} copied, {n} failed': '{n}개 복사, {n}개 실패',
  'Copying and verifying {s}  and {n} more': '복사와 검증: {s} 외 {n}개', 'Copying and verifying {s}': '복사와 검증: {s}', 'Copying {s}  and {n} more': '복사: {s} 외 {n}개', 'Copying {s}': '복사: {s}',
  'Paused — nothing is being read or written.': '일시정지 — 읽거나 쓰지 않습니다.', '{n} copied so far.': '지금까지 {n}개 복사했습니다.',
  'Estimating…': '계산 중…', 'estimating time left…': '남은 시간 계산 중…', 'Under a minute': '1분 미만', 'About {n} min': '약 {n}분', 'About {n} h {n} min': '약 {n}시간 {n}분', 'done around {s}': '{s}쯤 끝남', 'free around {s}': '{s}쯤 뺄 수 있음', 'less than a minute left': '1분 미만 남음', 'about {n} min left': '약 {n}분 남음', 'about {n} h {n} min left': '약 {n}시간 {n}분 남음',
  Waiting: '대기', Stopped: '중단됨', 'May hold another card': '다른 카드가 있을 수 있음', 'No other card here': '다른 카드 없음', 'Nothing to clean up': '정리할 것 없음', '{n} file(s) to clean up': '정리할 파일 {n}개',
  'in this source': '(이 원본)', '{n} file(s)': '파일 {n}개', '{s} to copy': '{s} 복사 예정', 'nothing new to copy': '새로 복사할 것 없음', 'To copy': '복사할 것', 'Already on the destination': '이미 대상에 있음', 'This backup': '이 백업', 'Free before': '지금 남은 공간', 'Free after': '복사 후 남는 공간', 'Short by {s}': '{s} 부족', Used: '사용 중', 'Not enough room for {s}': '{s} 담을 공간 부족',
  '{n} file(s) copied & verified': '{n}개 복사·검증', '✓ {n} file(s) copied & verified': '✓ {n}개 복사·검증', '{n} file(s) copied, not verified': '{n}개 복사, 검증 안 함', 'Nothing new to copy': '새로 복사할 것 없음', '✓ {n} file(s) re-checked': '✓ {n}개 다시 검사', '✓ Up to date': '✓ 최신', 'Up to date': '최신', 'size and date match, not read again': '크기와 날짜가 같음, 다시 읽지 않음', 'Nothing to copy': '복사할 것 없음',
  '{n} file(s) was copied without verification': '{n}개는 검증 없이 복사됨', '{n} file(s) were copied without verification': '{n}개는 검증 없이 복사됨', '{n} file(s) replaced (same name as another card)': '{n}개 교체(다른 카드와 같은 이름)', '{n} file(s) replaced': '{n}개 교체', 'old one kept in _G-Copy_Replaced': '이전 파일은 _G-Copy_Replaced에 보관', 'old ones kept in _G-Copy_Replaced': '이전 파일은 _G-Copy_Replaced에 보관', '{n} dates fixed': '날짜 {n}개 고침', '{n} cleaned up': '{n}개 정리', '{n} to clean up': '{n}개 정리 예정', 'Show in Finder': 'Finder에서 보기',
  'Report:': '리포트:',
  // the card can come out; backups behind it
  '{s} can come out': '{s} 이제 빼도 됩니다', 'Every file is verified on {s}. Do not format it until this backup has finished.': '모든 파일을 {s}에 검증했습니다. 이 백업이 끝날 때까지 포맷하지 마세요.', '{n} file(s) of {s} are not verified on {s}. Keep the card.': '{s}의 파일 {n}개가 {s}에 검증되지 않았습니다. 카드를 보관하세요.', 'Keep {s}': '{s} 보관하세요',
  'Copying on in the background': '뒤에서 계속 복사 중', 'These no longer need their card.': '카드는 이제 필요 없습니다.', 'Cancel the copying of {s}': '{s} 복사 취소', 'Click Again to Cancel': '취소하려면 다시 누르세요', 'waiting its turn': '차례를 기다리는 중', 'from {s} to {s}': '{s} → {s}',
  // the card's verdict
  'Can the card be formatted?': '카드를 포맷해도 되나요?', 'Where every file is': '모든 파일이 있는 곳',
  // finished
  'View Report': '리포트 보기', 'Verify Again': '다시 검증', 'Run Without': '빼고 실행', 'Run Without {s}': '{s} 빼고 실행', 'Run Again': '다시 실행', 'New Backup': '새 백업',
  'Copied, not verified': '복사됨, 검증 안 함', 'Copied & verified': '복사·검증', 'on every destination': '모든 대상 기준', 'Re-checked': '다시 검사', Skipped: '건너뜀', 'already up to date': '이미 최신', Failed: '실패', 'on {s}': '{s}', Time: '걸린 시간', 'avg {s}': '평균 {s}',
  'Sync: {n} file(s) no longer in the source were moved (not deleted) to each destination\'s _G-Copy_Removed folder.': '동기화: 원본에 없는 파일 {n}개를 지우지 않고 각 대상의 _G-Copy_Removed 폴더로 옮겼습니다.', 'Sync: {n} file(s) no longer in the source were left where they are.': '동기화: 원본에 없는 파일 {n}개를 그대로 두었습니다.', 'Sync: the destinations had nothing that is not in the source.': '동기화: 대상에 원본에 없는 파일이 없었습니다.',
  'Started from the queue: {s}': '대기열에서 시작: {s}', 'Scheduled run: {s}': '예약 실행: {s}', 'Verification was off: no checksum report (MHL) was written for the files copied in this run.': '검증을 꺼서, 이번에 복사한 파일의 체크섬 리포트(MHL)를 쓰지 않았습니다.',
  '{n} file(s) had the same size but a different date on the destination. Their content was read back and matches the source, so only the date was corrected — nothing was copied again.': '파일 {n}개는 대상에서 크기는 같고 날짜만 달랐습니다. 다시 읽어 보니 내용이 원본과 같아 날짜만 고쳤습니다 — 다시 복사하지 않았습니다.',
  '{n} copy needed a second try after a temporary problem (a read error or a checksum mismatch).': '일시적인 문제(읽기 오류나 체크섬 불일치)로 사본 {n}개를 다시 시도했습니다.', '{n} copies needed a second try after a temporary problem (a read error or a checksum mismatch).': '일시적인 문제(읽기 오류나 체크섬 불일치)로 사본 {n}개를 다시 시도했습니다.', 'Every file listed as copied was verified on its final try.': '복사됨으로 표시한 파일은 모두 마지막 시도에서 검증했습니다.',
  'Left out of the backup: {n} system file(s) such as .DS_Store and {n} link(s) or special file(s).': '백업에서 뺀 것: .DS_Store 같은 시스템 파일 {n}개, 링크·특수 파일 {n}개.', 'Left out of the backup: {n} system file(s) such as .DS_Store.': '백업에서 뺀 것: .DS_Store 같은 시스템 파일 {n}개.', 'Left out of the backup: {n} link or special file(s).': '백업에서 뺀 것: 링크·특수 파일 {n}개.', 'Left out of the backup: {n} system file(s) such as .DS_Store and {n} link or special file(s).': '백업에서 뺀 것: .DS_Store 같은 시스템 파일 {n}개, 링크·특수 파일 {n}개.',
  '{n} problem(s) (first {n} shown)': '문제 {n}건(처음 {n}건 표시)', '{n} problem(s)': '문제 {n}건', '{t} — {n} file(s) on {s}': '{t} — {s}의 파일 {n}개', '{t} — {n} file(s)': '{t} — 파일 {n}개', 'Show files': '파일 보기',
  // questions
  'Move and Continue': '옮기고 계속', 'Back Up Only': '백업만', 'Copy to {t}': '{t}에 복사', 'New Folders': '새 폴더', 'Replace (Old Files Kept)': '바꾸기(기존 파일 보관)', 'Use the Same Folder': '같은 폴더에 넣기', none: '없음', 'and {n} more': '외 {n}개', 'Nothing to clean up on this destination.': '이 대상에는 정리할 것이 없습니다.', '{n} file(s) with the same name, other content': '이름은 같고 내용이 다른 파일 {n}개', '{n} file(s) not in this source': '이 원본에 없는 파일 {n}개', 'no clash': '겹치지 않음', 'No other card is in the way here.': '여기에는 다른 카드가 없습니다.',
  'Your decision is needed': '확인이 필요합니다', 'Choose whether to clean up {n} file(s) that are no longer in the source.': '원본에 없는 파일 {n}개를 정리할지 고르세요.', '{s}: the folder on the destination seems to hold another card with the same name.': '{s}: 대상 폴더에 이름이 같은 다른 카드가 있는 것 같습니다.', '{s}: choose whether to clean up files that are no longer in the source.': '{s}: 원본에 없는 파일을 정리할지 고르세요.',
  // banner, queue, session
  'Queued backup in progress': '대기열 백업 진행 중', 'Scheduled run in progress': '예약 실행 진행 중', 'Backup in progress': '백업 진행 중', 'Queued backup': '대기열 백업', 'Scheduled run': '예약 실행', 'needs your decision — click View': '확인이 필요합니다 — "보기"를 누르세요', preparing: '준비 중', paused: '일시정지',
  'Queued backup {t}': '대기열 백업 {t}', 'Scheduled run {t}': '예약 실행 {t}', 'Backup {t}': '백업 {t}', 'done, not verified': '끝남, 검증 안 함', complete: '완료', cancelled: '취소됨', 'needs a look': '확인 필요', 'the card can come out': '카드를 빼도 됩니다',
  '{n} backup(s) finished': '백업 {n}개 완료', '{n} needs a look ({s}) — see This session below': '{n}개 확인 필요({s}) — 아래 "이번 작업" 참고', '{n} need a look ({s}) — see This session below': '{n}개 확인 필요({s}) — 아래 "이번 작업" 참고', 'last: {t}': '마지막: {t}',
  Queue: '대기열', '{n} backup(s) waiting. It starts when the running backup has finished.': '{n}개가 기다립니다. 진행 중인 백업이 끝나면 시작합니다.', '{n} backup(s) waiting. They start one after another when the running backup has finished.': '{n}개가 기다립니다. 진행 중인 백업이 끝나면 차례로 시작합니다.', '{n} backup(s) waiting. It starts when the running backup no longer needs its card.': '{n}개가 기다립니다. 진행 중인 백업이 카드를 다 쓰면 시작합니다.', '{n} backup(s) waiting. They start one after another when the running backup no longer needs its card.': '{n}개가 기다립니다. 진행 중인 백업이 카드를 다 쓰면 차례로 시작합니다.', 'These could not start.': '시작하지 못했습니다.', 'Number {n} in the queue': '대기열 {n}번째', 'Move Up': '위로', 'Move {s} up': '{s} 위로', 'Edit {s}': '{s} 편집', 'Let {s} start when its turn comes': '차례가 되면 {s} 시작', Release: '보류 해제', 'Being edited above — it waits until you save or cancel.': '위에서 편집 중입니다 — 저장하거나 취소할 때까지 기다립니다.', 'On hold — it does not start until released or saved.': '보류 중 — 해제하거나 저장해야 시작합니다.', 'Could not start: {t}': '시작하지 못했습니다: {t}',
  'Waiting to be checked…': '확인을 기다리는 중…', 'Could not be checked: {t}': '확인하지 못했습니다: {t}', '{s} — {n} file(s)': '{s} — 파일 {n}개', '{s} — nothing new to copy': '{s} — 새로 복사할 것 없음', '{s} — nothing new to copy (checking again…)': '{s} — 새로 복사할 것 없음(다시 확인 중…)', '{s} to copy (checking again…)': '{s} 복사 예정(다시 확인 중…)', '{s}: the folder seems to hold another card with the same name. It asks before copying.': '{s}: 폴더에 이름이 같은 다른 카드가 있는 것 같습니다. 복사하기 전에 물어봅니다.', '{s}: needs': '{s}: 필요한 공간', '(free space unknown)': '(남은 공간을 알 수 없음)', Fits: '들어감', 'Will not fit: about {s} free when its turn comes, after {s} for the backups before it': '공간 부족: 앞의 백업이 {2} 쓴 뒤 차례가 되면 약 {1} 남음', 'Will not fit: about {s} free when its turn comes': '공간 부족: 차례가 되면 약 {s} 남음', '{s} needs {s}; about {s} free when its turn comes ({s} still to be written before it)': '{s}: {s} 필요, 차례가 되면 약 {s} 남음(그 전에 {s} 더 씀)', '{s} needs {s}; about {s} free when its turn comes': '{s}: {s} 필요, 차례가 되면 약 {s} 남음',
  'This session': '이번 작업', 'Clear Finished': '끝난 항목 지우기', 'Click Again to Clear': '지우려면 다시 누르세요', Queued: '대기열', Scheduled: '예약', 'Available when the backup that is running has finished': '진행 중인 백업이 끝나면 볼 수 있습니다', 'Report for {s}': '{s} 리포트', 'View the result of {s}': '{s} 결과 보기', 'Clear {s} from this list': '{s} 목록에서 지우기', '{n} file(s) already there': '{n}개 이미 있음', 'All verified.': '모두 검증했습니다.', '{n} need a look: {s}': '{n}개 확인 필요: {s}', '{n} needs a look: {s}': '{n}개 확인 필요: {s}',
  // picker
  Home: '홈', 'System (/)': '시스템 (/)', 'Choose Folder': '폴더 선택', 'Choose Source': '원본 선택', 'Choose Destination': '대상 선택', 'Choose a Backup to Check': '검사할 백업 선택', 'Folder path': '폴더 경로', 'New folder name': '새 폴더 이름', 'New Folder': '새 폴더', 'Choose in Finder…': 'Finder에서 선택…', 'Choose in Explorer…': '탐색기에서 선택…', 'Choose in File Manager…': '파일 관리자에서 선택…', 'Choose This Folder': '이 폴더 선택', 'Enclosing folder': '상위 폴더', 'No folders inside ({n} file(s)).': '안에 폴더가 없습니다(파일 {n}개).', 'No folders inside.': '안에 폴더가 없습니다.', 'Click "Choose This Folder" to use this one.': '이 폴더를 쓰려면 "이 폴더 선택"을 누르세요.', 'Only folders can be added: {s}': '폴더만 추가할 수 있습니다: {s}',
  // report and history
  'Copy Report': '카피 리포트', 'Copy Report — {s}': '카피 리포트 — {s}', 'Show when a backup finishes': '백업이 끝나면 띄우기', 'Full Report': '전체 리포트', 'Print or Save as PDF…': '인쇄 또는 PDF로 저장…', Started: '시작', Finished: '끝', 'Average speed': '평균 속도', Checksum: '체크섬', 'Not verified': '검증 안 함', '{n} file(s), {s}': '파일 {n}개, {s}', '{n} file(s) copied': '{n}개 복사', 'Files read back and verified ({n})': '다시 읽어 검증한 파일 ({n})', File: '파일', Size: '크기', On: '대상', 'And {n} more file(s) — every file is listed in the MHL report on each destination.': '외 {n}개 — 모든 파일은 각 대상의 MHL 리포트에 있습니다.', 'Verification was off: no file was read back, and no checksum report was written.': '검증을 꺼서 파일을 다시 읽지 않았고 체크섬 리포트도 쓰지 않았습니다.', 'No file was read back in this run.': '이번 실행에서는 다시 읽은 파일이 없습니다.', '{n} file already on the destination with the same size and date is not listed: it was not read again.': '크기와 날짜가 같아 이미 있던 파일 {n}개는 다시 읽지 않아 목록에 없습니다.', '{n} files already on the destination with the same size and date are not listed: they were not read again.': '크기와 날짜가 같아 이미 있던 파일 {n}개는 다시 읽지 않아 목록에 없습니다.', 'report made {s}': '리포트 작성 {s}',
  'Copy Summary': '요약 복사', 'Copies today\'s backups as text, for a report or a message': '오늘 백업을 글자로 복사합니다(보고나 메시지용)', 'Removing a row does not touch the backup or its report on the destination.': '줄을 빼도 대상의 백업과 리포트는 그대로 있습니다.', 'Clear History…': '기록 지우기…', 'Click Again to Clear the History': '기록을 지우려면 다시 누르세요', 'No history yet.': '아직 기록이 없습니다.', 'Finished backups appear here.': '끝난 백업이 여기에 나옵니다.', Result: '결과', When: '시각', 'View Problems': '문제 보기', 'Takes it out of this list. The backup and its report on the destination stay.': '이 목록에서만 뺍니다. 대상의 백업과 리포트는 그대로 있습니다.', '{n} replaced': '{n}개 교체', Verified: '검증됨', 'Verified ×{n}': '검증됨 ×{n}', Cancelled: '취소됨', 'Could not run': '실행 못 함', 'Nothing found': '파일 없음', 'all verified': '모두 검증됨', '{n} needs a look': '{n}개 확인 필요', '{n} need a look': '{n}개 확인 필요', '{n} backup(s)': '백업 {n}개', 'G-Copy — last {n} backups': 'G-Copy — 최근 백업 {n}개',
  'Check needed — G-Copy': '확인 필요 — G-Copy', 'Paused — G-Copy': '일시정지 — G-Copy', 'Nothing found — G-Copy': '파일 없음 — G-Copy', 'Not verified — G-Copy': '검증 안 됨 — G-Copy', 'Up to date — G-Copy': '최신 — G-Copy', '✓ Done — G-Copy': '✓ 완료 — G-Copy', 'Cancelled — G-Copy': '취소됨 — G-Copy', '⚠ Check needed — G-Copy': '⚠ 확인 필요 — G-Copy', 'G-Copy — {t}': 'G-Copy — {t}', 'Queued backup: {t}': '대기열 백업: {t}', 'Scheduled run: {t}': '예약 실행: {t}', 'Backup: {t}': '백업: {t}',
  // schedules
  'Open G-Copy at login': '로그인할 때 G-Copy 열기', 'Add Schedule from Current Setup…': '지금 설정으로 예약 추가…', 'Save as Schedule': '예약으로 저장', 'Edit Schedule': '예약 편집', Name: '이름', Repeat: '반복', Daily: '매일', Weekly: '매주', 'Every few hours': '몇 시간마다', Days: '요일', 'Hour (0 to 23)': '시(0~23)', Minute: '분', Every: '간격', '{n} hour(s)': '{n}시간', 'First choose a source and a destination on the main screen': '먼저 메인 화면에서 원본과 대상을 고르세요', 'No schedules yet. Choose a source and a destination on the main screen, then click "Save as Schedule…".': '아직 예약이 없습니다. 메인 화면에서 원본과 대상을 고른 뒤 "예약으로 저장…"을 누르세요.', 'Turn on {s}': '{s} 켜기', 'Running now': '실행 중', 'Waiting — runs when the current backup finishes': '대기 중 — 진행 중인 백업이 끝나면 실행합니다', 'Really delete': '정말 삭제', 'Run Now': '지금 실행', 'Daily at {s}': '매일 {s}', 'Every hour': '1시간마다', 'Every {n} hours': '{n}시간마다', 'next {t}': '다음 {t}', off: '꺼짐', 'folder named after source': '원본 이름 폴더', 're-check earlier copies': '예전 사본도 다시 검사', sync: '동기화', 're-check': '다시 검사', 'not verified': '검증 안 함', 'to {s} first': '{s} 먼저',
  'Last run {t}': '마지막 실행 {t}', 'done, {n} copied': '완료, {n}개 복사', 'done, {n} copied (not verified)': '완료, {n}개 복사(검증 안 함)', 'done, {n} copied, {n} cleaned up': '완료, {n}개 복사, {n}개 정리', 'skipped — the disk was not connected': '건너뜀 — 디스크가 연결되지 않았습니다', 'needs a look — {n} failed': '확인 필요 — {n}개 실패', 'needs a look — {t}': '확인 필요 — {t}', 'today {s}': '오늘 {s}', 'tomorrow {s}': '내일 {s}', 'yesterday {s}': '어제 {s}',
  'Runs while G-Copy is open. Closing the window keeps G-Copy running in the menu bar.': 'G-Copy가 열려 있을 때 실행합니다. 창을 닫아도 메뉴 막대에서 계속 실행됩니다.', 'Runs only while G-Copy is running.': 'G-Copy가 켜져 있을 때만 실행합니다.', 'A run missed because the Mac was asleep or G-Copy was closed is made up once, as soon as possible.': 'Mac이 잠들었거나 G-Copy가 닫혀 있어 놓친 실행은 가능해지면 한 번 실행합니다.', 'If a disk is not connected at that time, that run is skipped and noted.': '그때 디스크가 연결되어 있지 않으면 건너뛰고 표시합니다.', 'Verification is off: these runs copy files without checking them, and write no checksum report.': '검증이 꺼져 있습니다: 검사 없이 복사하고 체크섬 리포트를 쓰지 않습니다.', 'Sync: scheduled runs move files no longer in the source to _G-Copy_Removed without asking — except when the source is empty or more than 25% of a destination would be moved; then nothing is moved and it is noted.': '동기화: 예약 실행은 원본에 없는 파일을 묻지 않고 _G-Copy_Removed로 옮깁니다. 단, 원본이 비었거나 대상의 25% 넘게 옮기게 되면 아무것도 옮기지 않고 표시합니다.',
  Sun: '일', Mon: '월', Tue: '화', Wed: '수', Thu: '목', Fri: '금', Sat: '토',
  // updates
  'Update ready': '업데이트 준비됨', 'Update {s} ready': '업데이트 {s} 준비됨', 'Update {s} available': '업데이트 {s} 있음', 'Click to download it': '누르면 내려받습니다', 'Downloading {s}': '{s} 내려받는 중', 'A new version is available': '새 버전이 있습니다', 'Restart to Update': '지금 다시 시작', 'Checking for updates…': '업데이트 확인 중…', 'G-Copy is up to date': '최신 버전입니다', 'Version {s} is the latest.': '{s} 버전이 최신입니다.', 'Could not check for updates': '업데이트를 확인하지 못했습니다', 'The update server could not be reached. Check the internet connection, then Try Again.': '업데이트 서버에 연결하지 못했습니다. 인터넷 연결을 확인한 뒤 "다시 시도"를 누르세요.', 'Try Again': '다시 시도', Download: '내려받기', 'Automatic updates are off, so it has not been downloaded yet.': '자동 업데이트가 꺼져 있어 아직 내려받지 않았습니다.', 'Downloading and checking the update…': '업데이트를 내려받고 확인하는 중…', 'Wait until the backup has finished': '백업이 끝날 때까지 기다리세요', 'A backup is running — it will be installed after you quit G-Copy.': '백업 중입니다 — G-Copy를 종료하면 설치합니다.', 'Choose Later and it installs when you quit G-Copy.': '"나중에"를 누르면 G-Copy를 종료할 때 설치합니다.', 'The update could not be installed.': '업데이트를 설치하지 못했습니다.', 'Restarting…': '다시 시작하는 중…',
  // checking a backup without its card
  'Check a Backup': '백업 검사', 'Backup being checked': '검사하는 백업', 'Reading the checksum reports': '체크섬 리포트를 읽는 중', 'Reading every file again': '모든 파일을 다시 읽는 중', 'Checked': '검사함', 'Amount': '양', 'Time taken': '걸린 시간', 'Stop Checking': '검사 중단', 'Check Another…': '다른 백업 검사…', 'Unchanged': '그대로', Damaged: '손상', Missing: '없어짐', 'Not readable': '읽지 못함', 'In no report': '리포트에 없음', 'Checking… {n}%': '검사 중… {n}%', 'Checking…': '검사 중…',
  'Nothing has changed since the backup': '백업한 그대로입니다', 'All {n} file(s) were read again and match the checksums of {n} report(s).': '파일 {n}개를 모두 다시 읽었고, 리포트 {n}개의 체크섬과 일치합니다.', '{n} file(s) are not as they were backed up': '백업한 때와 다른 파일 {n}개', '{n} file(s) is not as it was backed up': '백업한 때와 다른 파일 {n}개', '{n} other file(s) is unchanged. Copy these again from the card or from another backup.': '나머지 {n}개는 그대로입니다. 이 파일들은 카드나 다른 백업에서 다시 복사하세요.', '{n} other file(s) are unchanged. Copy these again from the card or from another backup.': '나머지 {n}개는 그대로입니다. 이 파일들은 카드나 다른 백업에서 다시 복사하세요.', 'The check could not run': '검사하지 못했습니다', 'The check was stopped': '검사를 중단했습니다', '{n} of {n} files had been read; {n} of them are unchanged.': '{2}개 중 {1}개를 읽었고, 그중 {3}개가 그대로입니다.', 'and {n} more problem(s)': '외 문제 {n}건',
  '{n} file(s) were moved to _G-Copy_Removed by a sync. They are not counted.': '파일 {n}개는 동기화로 _G-Copy_Removed에 옮겨져 세지 않았습니다.', '{n} file(s) are in no report, so there is nothing to compare them with': '파일 {n}개는 리포트에 없어 비교할 수 없습니다', '{n} file(s) have a kind of checksum G-Copy does not know. They were not compared.': '파일 {n}개는 G-Copy가 모르는 체크섬이라 비교하지 않았습니다.',
  'Its content is not what was backed up': '내용이 백업한 때와 다릅니다', 'Its size is {n} bytes instead of {n}': '크기가 {n}바이트입니다(원래 {n}바이트)', 'This checksum report cannot be read': '이 체크섬 리포트를 읽을 수 없습니다', 'It is not there any more': '파일이 없습니다', 'There is no checksum report (MHL) in this folder, so there is nothing to compare with. Choose a folder that G-Copy backed up into with verification on.': '이 폴더에 체크섬 리포트(MHL)가 없어 비교할 수 없습니다. G-Copy가 검증을 켜고 백업한 폴더를 고르세요.', 'A backup is running. Check this folder when it has finished.': '백업이 진행 중입니다. 끝난 뒤에 검사하세요.', 'Another folder is being checked': '다른 폴더를 검사하고 있습니다', 'Cannot read the folder: {t}': '폴더를 읽을 수 없습니다: {t}',
  // messages of the engine
  'Lost the connection to G-Copy. Check that the app is running — this screen comes back by itself when it reconnects.': 'G-Copy와 연결이 끊겼습니다. 앱이 켜져 있는지 확인하세요 — 다시 연결되면 화면이 돌아옵니다.', 'Session expired.': '세션이 끝났습니다.', 'Open the address shown where G-Copy was started.': 'G-Copy를 시작한 곳에 표시된 주소를 여세요.', 'Something went wrong ({n})': '문제가 생겼습니다({n})',
  'The day folder cannot contain \\ or :': '촬영일 폴더 이름에 \\ 나 : 는 쓸 수 없습니다', 'A name in the day folder cannot start with a dot': '촬영일 폴더 이름은 점으로 시작할 수 없습니다', 'G-Copy or the system uses this folder name itself: {s}': 'G-Copy나 시스템이 쓰는 폴더 이름입니다: {s}', 'The day folder\'s name is too long': '촬영일 폴더 이름이 너무 깁니다', 'The destination to copy to first is not one of the destinations: {s}': '먼저 복사할 곳이 대상에 없습니다: {s}',
  'The disk is full': '디스크가 가득 찼습니다', 'Permission denied': '권한이 없습니다', 'File or folder not found — the disk may have been disconnected': '파일이나 폴더를 찾을 수 없습니다 — 디스크 연결이 끊겼을 수 있습니다', 'I/O error — possibly a problem with the disk or cable': '입출력 오류 — 디스크나 케이블 문제일 수 있습니다', 'The volume is read-only': '읽기 전용 디스크입니다', 'The file name or path is too long': '파일 이름이나 경로가 너무 깁니다', 'is a directory': '같은 이름의 폴더가 있습니다', 'not a directory': '같은 이름의 파일이 있습니다', 'file exists': '이미 있습니다', 'permission denied': '권한 없음', 'no space left on device': '남은 공간 없음', 'no such file or directory': '없음', 'input/output error': '입출력 오류', 'read-only file system': '읽기 전용',
  '{s} folder not found: {s}. Check that its disk or NAS is connected.': '{t} 폴더를 찾을 수 없습니다: {s}. 디스크나 NAS가 연결되어 있는지 확인하세요.', '{s} is not a folder: {s}. Choose a folder instead.': '{t} 폴더가 아닙니다: {s}. 폴더를 고르세요.', '{s} path is not valid: {s}': '{t} 경로가 올바르지 않습니다: {s}',
  '{s} is the source {s} itself or inside it, so the backup would copy into itself. Choose a folder on another disk.': '{s}: 원본 {s}와 같거나 그 안에 있어 자기 안에 복사하게 됩니다. 다른 디스크의 폴더를 고르세요.', 'Cannot write to {s} ({s}). Check that the disk is not read-only and that you may write to this folder.': '{s}에 쓸 수 없습니다({s}). 읽기 전용이 아닌지, 이 폴더에 쓸 권한이 있는지 확인하세요.', 'The same destination is selected twice: {s}. Remove one of them.': '같은 대상을 두 번 골랐습니다: {s}. 하나를 빼세요.', 'Two sources have the same name ({s}, {s}) — they would go into the same folder on the destination, so back them up one at a time': '원본 두 개의 이름이 같습니다({s}, {s}) — 같은 폴더에 들어가게 되므로 하나씩 백업하세요', 'Choose at least one source': '원본을 하나 이상 고르세요', 'Choose at least one destination': '대상을 하나 이상 고르세요',
  '{s} needs {s} but has {s} free. Free up space on it or choose another destination.': '{s}: {s} 필요하지만 {s} 남았습니다. 공간을 비우거나 다른 대상을 고르세요.', '{s}. Free up space on them or choose other destinations.': '{t}. 공간을 비우거나 다른 대상을 고르세요.', '{s} needs {s} but has {s} free': '{s}: {s} 필요하지만 {s} 남음',
  'Cannot read: {t}': '읽을 수 없습니다: {t}', 'Cannot create folder: {t}': '폴더를 만들 수 없습니다: {t}', 'Cannot create the folder: {t}': '폴더를 만들 수 없습니다: {t}', 'Cannot write the report (MHL): {t}': '리포트(MHL)를 쓸 수 없습니다: {t}', 'Cannot open the source file: {t}': '원본 파일을 열 수 없습니다: {t}', 'Source read error: {t}': '원본 읽기 오류: {t}', 'Write error: {t}': '쓰기 오류: {t}', 'Verification read error: {t}': '검증 중 읽기 오류: {t}', 'Cannot create the file on the destination: {t}': '대상에 파일을 만들 수 없습니다: {t}', 'Cannot flush to disk: {t}': '디스크에 기록할 수 없습니다: {t}', 'Cannot give the file its final name: {t}': '파일 이름을 마무리할 수 없습니다: {t}', 'Cannot set the previous version aside: {t}': '이전 파일을 옮겨 둘 수 없습니다: {t}', 'The source file changed while it was being copied — run again': '복사하는 동안 원본 파일이 바뀌었습니다 — 다시 실행하세요', 'Checksum mismatch — the copy was discarded (source {s}, destination {s})': '체크섬 불일치 — 사본을 버렸습니다(원본 {s}, 대상 {s})', 'Stopped using this destination: {t}. The remaining files were not copied here.': '이 대상을 더 쓰지 않습니다: {t}. 나머지 파일은 여기에 복사하지 않았습니다.', 'The copy on {s} has gone bad and the card is not connected — connect the card and run again': '{s}의 사본이 손상되었는데 카드가 연결되어 있지 않습니다 — 카드를 연결하고 다시 실행하세요',
  'Sync: cannot read the destination folder: {t}': '동기화: 대상 폴더를 읽을 수 없습니다: {t}', 'Sync: cannot create the folder for removed files: {t}': '동기화: 정리할 파일을 옮길 폴더를 만들 수 없습니다: {t}', 'Sync: cannot move the file (left where it was, nothing deleted): {t}': '동기화: 파일을 옮길 수 없습니다(그대로 두었고 지우지 않았습니다): {t}',
  '{s}: this destination stopped during the backup, so sync clean-up was skipped.': '{s}: 백업 중에 이 대상이 멈춰 동기화 정리를 건너뛰었습니다.', '{s}: part of the source could not be read, so sync clean-up was skipped. Files on the destination were left as they are.': '{s}: 원본 일부를 읽지 못해 동기화 정리를 건너뛰었습니다. 대상의 파일은 그대로 두었습니다.', 'Scheduled run: sync clean-up was skipped because {t}. Run it yourself to review the list and decide.': '예약 실행: 동기화 정리를 건너뛰었습니다({t}). 직접 실행해 목록을 보고 결정하세요.', 'too many files would be moved from {s} ({n} files, {n}% of its files)': '{s}에서 너무 많은 파일을 옮기게 됩니다: {n}개, 전체의 {n}%',
  '{s}: an earlier run was interrupted, and its report could not be recovered ({s}).': '{s}: 이전 실행이 중단되었고 리포트를 되살리지 못했습니다({s}).', '{s}: an earlier run was interrupted before it wrote its report. The report for the {n} files it had verified was recovered: {s}': '{s}: 이전 실행이 리포트를 쓰기 전에 중단되었습니다. 그때 검증한 파일 {n}개의 리포트를 되살렸습니다: {s}',
  '{s} on the destination had the same name as files in the source but other content — this may be another card with the same name. They were replaced; the old ones are kept in {s}.': '대상의 {t} 원본과 이름은 같지만 내용이 달랐습니다 — 이름이 같은 다른 카드일 수 있습니다. 새 파일로 바꾸고 이전 파일은 {s}에 보관했습니다.', 'The destination folder already held {s} that the source does not have — this may be another card with the same name. Both are now in one folder.': '대상 폴더에 원본에 없는 {t}가 이미 있었습니다 — 이름이 같은 다른 카드일 수 있습니다. 지금은 한 폴더에 함께 있습니다.', '{s}: {s} holds another card, so this one continues in {s}, where it was copied before.': '{s}: {s}에는 다른 카드가 있어, 이 카드는 전에 복사하던 {s}에서 계속합니다.',
  '{s}: {t} copied earlier without verification differed from the source and {s} copied again. The differing {s} kept in {s}.': '{s}: 검증 없이 복사했던 {t}가 원본과 달라 다시 복사했습니다. 달랐던 파일은 {5}에 보관했습니다.', '{s}: {t} on this destination no longer matched the source (same size and date, different content) and {s} copied again from the source. The differing {s} kept in {s} — if the source could be the damaged one, compare them before deleting anything.': '{s}: 이 대상의 {t}가 원본과 달라져 있어(크기와 날짜는 같고 내용이 다름) 원본에서 다시 복사했습니다. 달랐던 파일은 {5}에 보관했습니다 — 원본이 손상되었을 수도 있으면 지우기 전에 비교하세요.',
  'Without a folder named after the source there is no new folder to copy into': '원본 이름의 폴더를 쓰지 않으면 새 폴더에 복사할 수 없습니다', 'Unsupported checksum algorithm: {s}': '지원하지 않는 체크섬입니다: {s}', 'the disk is full': '디스크가 가득 찼습니다', 'too many errors in a row': '오류가 연달아 너무 많습니다', 'the source is empty': '원본이 비어 있습니다', '{s} path is empty': '{t} 경로가 비어 있습니다', 'Cannot check the destination: {t}': '대상을 확인할 수 없습니다: {t}',
  'Not copied: the destination has a folder or link with this name': '복사하지 못했습니다: 대상에 같은 이름의 폴더나 링크가 있습니다', 'upper/lower case': '대소문자', 'upper/lower case or in how letters are composed (Unicode form)': '대소문자나 글자 조합 방식(유니코드)', 'in how letters are composed (Unicode form)': '글자 조합 방식(유니코드)', 'Not copied: the source also has {s}, a name that differs only in {t}. This destination treats them as the same name and cannot keep both — rename one of them.': '복사하지 못했습니다: 원본에 {2}만 다른 이름 {1}도 있습니다. 이 대상은 둘을 같은 이름으로 봅니다 — 하나의 이름을 바꾸세요.',
  'the copy on the first destination differs': '먼저 복사한 사본이 다릅니다', 'the content differs': '내용이 다릅니다', '{s}: this volume does not keep modification dates. Copies are verified, but the next run has to read these files again to check them.': '{s}: 이 디스크는 수정 날짜를 보존하지 않습니다. 사본은 검증했지만 다음 실행에서 이 파일들을 다시 읽어 확인해야 합니다.', '{s}: this volume does not keep modification dates, so the next run has to read these files again to compare them.': '{s}: 이 디스크는 수정 날짜를 보존하지 않아, 다음 실행에서 이 파일들을 다시 읽어 비교해야 합니다.',
  'This copy was verified, but no longer matches the card. It was moved to {s} — run again to copy it from the card once more': '검증했던 사본이 카드와 달라졌습니다. {s}(으)로 옮겼습니다 — 다시 실행하면 카드에서 다시 복사합니다', 'This copy was verified, but no longer matches the card — run again to copy it from the card once more': '검증했던 사본이 카드와 달라졌습니다 — 다시 실행하면 카드에서 다시 복사합니다', 'This copy was verified, but can no longer be read: {t}. It was moved to {s} — run again to copy it from the card once more': '검증했던 사본을 읽을 수 없습니다: {t}. 옮긴 곳: {s} — 다시 실행하면 카드에서 다시 복사합니다', 'This copy was verified, but can no longer be read: {t} — run again to copy it from the card once more': '검증했던 사본을 읽을 수 없습니다: {t} — 다시 실행하면 카드에서 다시 복사합니다',
  'it did not answer within a minute': '1분 안에 응답이 없었습니다', 'Cannot read the settings': '설정을 읽을 수 없습니다', 'Cannot read the request': '요청을 읽을 수 없습니다', 'Enter a time between 00:00 and 23:59: {s}': '00:00에서 23:59 사이로 입력하세요: {s}', 'Choose an interval of 1, 2, 3, 4, 6, 8, 12 or 24 hours': '간격은 1, 2, 3, 4, 6, 8, 12, 24시간 중에서 고르세요',
  'A backup is already running': '이미 백업이 진행 중입니다', 'The backup is still running': '백업이 아직 진행 중입니다', 'G-Copy is quitting': 'G-Copy를 종료하는 중입니다', 'There is nothing to pause right now. A backup can be paused while it is copying.': '지금은 일시정지할 것이 없습니다. 복사하는 동안에만 일시정지할 수 있습니다.', 'There is no backup to resume': '계속할 백업이 없습니다', 'There is nothing to confirm right now': '지금은 확인할 것이 없습니다', 'There is nothing to answer right now': '지금은 답할 것이 없습니다', 'The queue is full (50 backups). Wait for some to finish.': '대기열이 가득 찼습니다(50개). 몇 개가 끝날 때까지 기다리세요.', 'A folder with this name already exists': '같은 이름의 폴더가 이미 있습니다', 'A folder name cannot contain / \\ or :': '폴더 이름에 / \\ : 는 쓸 수 없습니다', 'Enter a full path (for example /Volumes/NAS/Project)': '전체 경로를 입력하세요(예: /Volumes/NAS/Project)', 'Folder not found: {s}. Check the spelling, or that the disk or NAS is connected.': '폴더를 찾을 수 없습니다: {s}. 철자를 확인하거나, 디스크나 NAS가 연결되어 있는지 확인하세요.', 'Folder not found': '폴더를 찾을 수 없습니다', 'Cannot open the folder (permission denied): {s}. Allow G-Copy to use it in System Settings › Privacy & Security, or choose another folder.': '폴더를 열 권한이 없습니다: {s}. 시스템 설정 › 개인정보 보호 및 보안에서 G-Copy를 허용하거나 다른 폴더를 고르세요.', 'Cannot open the folder: {t}': '폴더를 열 수 없습니다: {t}', 'Cannot save the schedule: {t}': '예약을 저장할 수 없습니다: {t}', 'Schedule not found': '예약을 찾을 수 없습니다', 'Enter a name': '이름을 입력하세요', 'Keep the name within 60 characters': '이름은 60자까지 쓸 수 있습니다', 'Choose at least one day': '요일을 하나 이상 고르세요', 'This backup is no longer in the history.': '이 백업은 기록에 없습니다.', 'This backup is no longer in the queue: it has started, or was removed. Your changes were not saved — use Add to Queue to add them as a new backup.': '이 백업은 대기열에 없습니다: 시작했거나 뺐습니다. 변경은 저장되지 않았습니다 — "대기열에 추가"로 새 백업을 넣으세요.', 'This backup is no longer in the queue: it has started, or was removed.': '이 백업은 대기열에 없습니다: 시작했거나 뺐습니다.', 'The size could not be worked out': '크기를 알 수 없습니다', 'Cannot save the history': '기록을 저장할 수 없습니다', 'Cannot save the settings': '설정을 저장할 수 없습니다',
};
const KO_MONTH = { Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6, Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12 };

const koPatterns = [
  [/^(?:(\d+)h )?(?:(\d+)m )?(\d+)s$/, (m) => [m[1] && m[1] + '시간', m[2] && m[2] + '분', m[3] + '초'].filter(Boolean).join(' ')],
  [/^(\d+)h (\d+)m$/, (m) => m[1] + '시간 ' + m[2] + '분'],
  [/^(?:(Sun|Mon|Tue|Wed|Thu|Fri|Sat), )?(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) (\d+)( .+)?$/, (m) => KO_MONTH[m[2]] + '월 ' + m[3] + '일' + (m[1] ? '(' + KO[m[1]] + ')' : '') + (m[4] || '')],
  [/^Weekly on (.+) at (\S+)$/, (m) => '매주 ' + (m[1] === 'weekdays' ? '평일' : m[1].split(', ').map((d) => KO[d] || d).join('·')) + ' ' + m[2]],
];
for (const [en, to] of Object.entries(KO)) {
  if (!/\{|\(s\)/.test(en)) continue;
  const kinds = [];
  const re = en.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\\\(s\\\)/g, 's?')
    .replace(/\{([nst])\}/g, (_, k) => { kinds.push(k); return k === 'n' ? '([\\d,]+)' : '(.+?)'; });
  const outKinds = [...to.matchAll(/\{([nst])\}/g)].map((x) => x[1]);
  koPatterns.push([new RegExp('^' + re + '$', 's'), (m) => {
    // The same kinds in the same order; a sentence whose Korean word order
    // differs names them by number: {1}, {2}…
    const left = { n: [], s: [] };
    kinds.forEach((k, i) => left[k === 'n' ? 'n' : 's'].push(m[i + 1]));
    return to.replace(/\{([nst])\}|\{(\d)\}/g, (_, k, i) => {
      if (i) return tr(m[i]);
      const v = left[k === 'n' ? 'n' : 's'].shift();
      return k === 't' || (k === 's' && !outKinds.includes('t') && kinds.includes('t')) ? tr(v) : v;
    });
  }]);
}

// tr: a text of the app in Korean, or itself when there is none.
const koSeen = new Map();
function tr(text) {
  if (!text || !/[A-Za-z]/.test(text)) return text;
  if (koSeen.has(text)) return koSeen.get(text);
  const [, pre, s, post] = text.match(/^(\s*)([\s\S]*?)(\s*)$/);
  const out = pre + trCore(s) + post;
  if (koSeen.size > 3000) koSeen.clear(); // changing figures
  koSeen.set(text, out);
  return out;
}
function trCore(s) {
  if (Object.hasOwn(KO, s) && !s.includes('{')) return KO[s];
  if (/(^| )· /.test(s)) return s.split(/(\s*·\s+)/).map((p, i) => (i % 2 ? p : tr(p))).join('');
  for (const [re, f] of koPatterns) { const m = s.match(re); if (m && !m.slice(1).some((x) => /[.!?] [A-Z]/.test(x || ''))) return f(m); } // a blank never spans two sentences
  const reason = s.match(/^(.+) \(([^()]+)\)$/); // "Permission denied (mkdir …)"
  if (reason && tr(reason[1]) !== reason[1]) return tr(reason[1]) + ' (' + tr(reason[2]) + ')';
  const parts = s.split(/(?<=[.!?…]) (?=[A-Z0-9"])/);
  return parts.length > 1 ? parts.map(tr).join(' ') : s;
}
// T: for texts that do not end up on the page as they are (notifications,
// the window's title, or next to a name).
const T = (s) => (ko() ? tr(s) : s);

// ── keeping the page in the chosen language ─────────────────────────────

const koWas = new WeakMap(); // node → { key: [English, Korean] }
const KO_ATTRS = ['title', 'aria-label', 'placeholder'];

function koSwap(node, key, get, set) {
  const now = get();
  const was = (koWas.get(node) || {})[key];
  if (!ko()) { if (was && now === was[1]) set(was[0]); return; }
  if (!now || (was && now === was[1])) return;
  const to = tr(now);
  if (to === now) return;
  koWas.set(node, { ...koWas.get(node), [key]: [now, to] });
  set(to);
}
function koText(n) { if (n.parentElement && !n.parentElement.closest(KO_RAW)) koSwap(n, 'text', () => n.data, (v) => { n.data = v; }); }
function koAttrs(el) { if (!el.closest(KO_RAW)) for (const a of KO_ATTRS) if (el.hasAttribute(a)) koSwap(el, a, () => el.getAttribute(a), (v) => el.setAttribute(a, v)); }
function koWalk(root) {
  if (root.nodeType === Node.TEXT_NODE) return koText(root);
  if (root.nodeType !== Node.ELEMENT_NODE) return;
  koAttrs(root);
  const w = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) if (n.nodeType === Node.TEXT_NODE) koText(n); else koAttrs(n);
}
// Runs before the next frame is drawn: the English is never seen.
new MutationObserver((list) => {
  if (!ko()) return;
  for (const m of list) {
    if (m.type === 'childList') m.addedNodes.forEach(koWalk);
    else if (m.type === 'attributes') koAttrs(m.target);
    else koText(m.target);
  }
}).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: KO_ATTRS });
