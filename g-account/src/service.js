'use strict';
/**
 * 화면(renderer)이 부를 수 있는 일을 모아 둔 곳. Electron 과 무관하게 만들어 테스트에서도 그대로 씁니다.
 * 모든 결과는 { ok } 또는 { err, auth } 로 돌려줍니다(auth=true 면 로그인이 필요하다는 뜻).
 */

const { Auth, parseClientFile } = require('./auth');
const { SheetsClient, AuthError, parseSpreadsheetId } = require('./sheets');
const { Ledger } = require('./ledger');
const { sendMail, parseAddresses } = require('./gmail');
const { UserError, SHEET_TITLE } = require('./core');

const LEDGER_CALLS = new Set(['getData', 'addJob', 'updateJob', 'deleteJob', 'setVatBasis', 'createNextYear', 'setBiz', 'setMail', 'addQuote']);

class Service {
  /**
   * @param {object} o
   * @param {import('./store').Store} o.store
   * @param {(url: string) => any} o.openExternal
   * @param {() => Promise<string|null>} o.pickFile  파일 고르기 창. 고른 파일의 내용(취소면 null).
   * @param {typeof fetch} [o.fetch]
   * @param {() => string} [o.today]
   * @param {(e: Error) => void} [o.log]
   * @param {import('./updater').Updater} [o.updater]
   * @param {() => void} [o.quit]  업데이트를 설치할 때 앱을 끝냅니다.
   * @param {(name: string) => Promise<string|null>} [o.savePdf]  견적서를 PDF로 저장. 저장한 경로(취소면 null).
   * @param {() => Promise<boolean>} [o.print]  견적서 인쇄. 인쇄했으면 true(취소면 false).
   * @param {() => Promise<Buffer>} [o.makePdf]  견적서 PDF 내용(메일 첨부용, 파일로 저장하지 않음).
   */
  constructor(o) {
    this.o = o;
    this.store = o.store;
    this.auth = new Auth({ store: o.store, openExternal: o.openExternal, fetch: o.fetch });
    this.ledger = null;
  }

  client(spreadsheetId) {
    return new SheetsClient({ spreadsheetId, getToken: (force) => this.auth.getAccessToken(force), fetch: this.o.fetch });
  }

  getLedger() {
    const id = this.store.get().spreadsheetId;
    if (!id) throw new UserError('매출 장부 시트를 먼저 연결해 주세요.');
    if (!this.ledger || this.ledger.client.id !== id) {
      this.ledger = new Ledger(this.client(id), { today: this.o.today, dismissed: () => this.store.get().dismissed || [] });
    }
    return this.ledger;
  }

  status() {
    const c = this.store.get();
    return {
      hasClient: !!this.auth.client,
      signedIn: this.auth.signedIn,
      email: c.email || '',
      spreadsheetId: c.spreadsheetId || '',
      spreadsheetTitle: c.spreadsheetTitle || '',
      canSendMail: this.auth.canSendMail,
    };
  }

  /** 이름으로 일을 실행하고, 오류를 화면에 보여 줄 문장으로 바꿉니다. */
  async run(name, args = []) {
    try {
      return { ok: await this.dispatch(name, Array.isArray(args) ? args : []) };
    } catch (e) {
      if (!(e instanceof UserError) && this.o.log) this.o.log(e);
      return { err: e instanceof UserError ? e.message : '예상하지 못한 오류: ' + e.message, auth: e instanceof AuthError, ...(e.code ? { code: e.code } : {}) };
    }
  }

  async dispatch(name, args) {
    if (LEDGER_CALLS.has(name)) return this.getLedger()[name](...args);
    switch (name) {
      case 'status':
        return this.status();
      case 'pickClient': {
        const text = await this.o.pickFile();
        if (text == null) return this.status();
        this.auth.setClient(parseClientFile(text));
        return this.status();
      }
      case 'signIn':
        await this.auth.signIn();
        return this.status();
      case 'signOut':
        await this.auth.signOut();
        return this.status();
      case 'setSheet': {
        const id = parseSpreadsheetId(args[0]);
        if (!id) throw new UserError('시트 주소가 아닙니다. 브라우저 주소창의 https://docs.google.com/spreadsheets/d/… 주소를 그대로 붙여 넣어 주세요.');
        const meta = await this.client(id).meta(SHEET_TITLE); // 열 수 있고 「장부」 탭이 있는지 확인
        this.store.set({ spreadsheetId: id, spreadsheetTitle: meta.title, dismissed: [] });
        this.ledger = null;
        return this.status();
      }
      case 'dismissCheck': {
        // 점검 목록에서 「문제없음」으로 숨긴 항목. 행 내용이 바뀌면 다시 보입니다.
        const key = String(args[0] || '');
        if (!key) throw new UserError('숨길 항목이 없습니다.');
        const list = new Set(this.store.get().dismissed || []);
        list.add(key);
        this.store.set({ dismissed: [...list].slice(-500) });
        return this.getLedger().getData();
      }
      case 'resetChecks':
        this.store.set({ dismissed: [] });
        return this.getLedger().getData();
      case 'update:status':
        return this.o.updater ? this.o.updater.state : { status: 'unsupported', current: '', error: '' };
      case 'update:check':
        if (!this.o.updater) throw new UserError('업데이트를 확인할 수 없습니다.');
        return this.o.updater.check({ download: true });
      case 'update:install':
        if (!this.o.updater) throw new UserError('업데이트를 설치할 수 없습니다.');
        try { this.o.updater.install({ relaunch: true }); } catch (e) { throw new UserError(e.message); }
        if (this.o.quit) this.o.quit();
        return this.o.updater.state;
      case 'quote:pdf': {
        // 화면에 그려 둔 견적서(인쇄용 영역)를 PDF로 저장합니다. 취소하면 null.
        if (!this.o.savePdf) throw new UserError('이 환경에서는 PDF로 저장할 수 없습니다.');
        const name = String(args[0] || '견적서').replace(/[\\/:*?"<>|\n\r]+/g, ' ').trim().slice(0, 120) || '견적서';
        return this.o.savePdf(name.endsWith('.pdf') ? name : name + '.pdf');
      }
      case 'mail:grant':
        // Gmail 보내기 권한을 더해 다시 로그인합니다(시트 권한은 그대로).
        await this.auth.signIn({ gmail: true });
        if (!this.auth.canSendMail) throw new UserError('Gmail 보내기 권한이 허용되지 않았습니다. 다시 누르고, 구글 화면에서 「Gmail로 이메일 보내기」 항목에 체크해 주세요.');
        return this.status();
      case 'quote:mail': {
        // 화면에 그려 둔 견적서를 PDF로 만들어 Gmail로 보냅니다. 받는 사람은 거래처별로 시트에 기억합니다.
        const m = args[0] || {};
        const to = parseAddresses(m.to, '받는 사람');
        const cc = String(m.cc || '').trim() ? parseAddresses(m.cc, '참조') : [];
        const subject = String(m.subject || '').trim();
        if (!subject) throw new UserError('제목을 입력해 주세요.');
        if (!this.o.makePdf) throw new UserError('이 환경에서는 견적서 PDF를 만들 수 없습니다.');
        const name = String(m.fileName || '견적서').replace(/[\\/:*?"<>|\n\r]+/g, ' ').trim().slice(0, 120) || '견적서';
        const pdf = await this.o.makePdf();
        const id = await sendMail({ getToken: (force) => this.auth.getAccessToken(force), fetch: this.o.fetch }, {
          to, cc, subject, body: String(m.body || ''), fileName: name.endsWith('.pdf') ? name : name + '.pdf', pdf,
        });
        let remembered = true;
        if (m.client) {
          try { await this.getLedger().setMail(String(m.client), to.join(', ')); } catch (e) { remembered = false; if (this.o.log) this.o.log(e); }
        }
        return { id, to, remembered };
      }
      case 'quote:print':
        if (!this.o.print) throw new UserError('이 환경에서는 인쇄할 수 없습니다.');
        return this.o.print();
      case 'reset':
        await this.auth.signOut();
        this.store.set({ client: null, spreadsheetId: '', spreadsheetTitle: '' });
        this.ledger = null;
        return this.status();
      default:
        throw new UserError('알 수 없는 요청: ' + name);
    }
  }
}

module.exports = { Service };
