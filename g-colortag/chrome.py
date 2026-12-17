# Copyright (c) 2026 GRAYZONE. All rights reserved.
"""맥 창 모양 (GRAY ZONE 공통 규칙, 2026-12-17): 제목 표시줄 띠를 없애고 상단 바를 창 맨 위에 붙인다.

- 신호등 단추는 macOS 기본 자리(위 28pt 안)에 그대로 둔다.
- 화면(웹)은 html.macwin 이면 상단 바 왼쪽 여백 78pt, 전체 화면이면(body.macfs) 16pt.
- 상단 바의 빈 곳을 끌면 창이 옮겨지고, 두 번 누르면 맥 설정(시스템 설정 > 데스크탑 및 Dock > 제목 막대 이중 클릭)대로 확대/축소.
  어디가 '빈 곳'인지는 화면이 알려 준다(set_drag): 상단 바 높이와, 그 안의 버튼·입력칸 자리.
  pywebview 는 제목 표시줄이 있는 창에서 끌기를 지원하지 않으므로, 웹뷰의 mouseDown 을 가로채 직접 처리한다.
"""
import threading

DRAG = {"on": False, "h": 0.0, "holes": [], "win": None}   # 화면이 알려 준 끌기 영역 (웹 좌표, pt)
LOCK = threading.Lock()


def set_drag(on, height, holes):
    """HTTP 스레드에서: 화면이 알려 준 상단 바 높이와 버튼 자리 [[x, y, w, h], ...]."""
    with LOCK:
        DRAG.update(on=bool(on), h=float(height or 0), holes=[[float(v) for v in r[:4]] for r in (holes or [])][:64])


def _in_drag_area(x, y):
    with LOCK:
        if not DRAG["on"] or y < 0 or y > DRAG["h"]:
            return False
        return not any(hx <= x <= hx + hw and hy <= y <= hy + hh for hx, hy, hw, hh in DRAG["holes"])


def _double_click(window):
    import AppKit
    act = AppKit.NSUserDefaults.standardUserDefaults().persistentDomainForName_("NSGlobalDomain") or {}
    act = act.get("AppleActionOnDoubleClick")
    if act is None:  # 예전 설정 이름
        mini = (AppKit.NSUserDefaults.standardUserDefaults().persistentDomainForName_("NSGlobalDomain") or {}).get(
            "AppleMiniaturizeOnDoubleClick")
        act = "Minimize" if mini else "Maximize"
    if str(act) == "Minimize":
        window.performMiniaturize_(None)
    elif str(act) != "None":
        window.performZoom_(None)


def _titlebar_views(win):
    """제목 표시줄 영역의 뷰들 (테마 프레임 바로 아래의, 내용 뷰가 아닌 것)."""
    frame = win.contentView().superview()
    return [v for v in (frame.subviews() or []) if v is not win.contentView()] if frame is not None else []


def apply_style():
    """메인 스레드에서. 창이 보인 뒤에도 다시 불러 덮어쓴 값을 바로잡는다."""
    import AppKit
    win, wv = DRAG.get("win"), DRAG.get("wv")
    if win is None:
        return
    win.setStyleMask_(win.styleMask() | AppKit.NSWindowStyleMaskFullSizeContentView)
    win.setTitlebarAppearsTransparent_(True)
    win.setTitleVisibility_(AppKit.NSWindowTitleHidden)
    try:  # 제목 표시줄 아래 경계선 없음
        win.setTitlebarSeparatorStyle_(1)  # NSTitlebarSeparatorStyleNone
    except Exception:
        pass
    # pywebview 는 제목 표시줄 영역(테마 프레임의 마지막 하위 뷰)에 회색 배경을 직접 칠함 → 투명으로
    for v in _titlebar_views(win):
        try:
            v.setBackgroundColor_(AppKit.NSColor.clearColor())
        except Exception:
            pass
    # 내용이 제목 표시줄 아래까지 올라오면 웹 화면이 '가려지는 부분'(28pt)만큼 여백을 더해 스크롤이 생김 → 여백 없음
    if wv is not None:
        for key in ("automaticallyAdjustsContentInsets", "_automaticallyAdjustsContentInsets"):
            try:
                wv.setValue_forKey_(False, key)
            except Exception:
                pass
        for sel, val in (("setObscuredContentInsets_", AppKit.NSEdgeInsets(0, 0, 0, 0)),
                         ("_setTopContentInset_", 0.0), ("_setObscuredInsets_", AppKit.NSEdgeInsets(0, 0, 0, 0))):
            objc_sel = sel[:-1].replace("_", ":") + ":" if not sel.startswith("_") else "_" + sel[1:-1].replace("_", ":") + ":"
            if wv.respondsToSelector_(objc_sel):
                try:
                    getattr(wv, sel)(val)
                except Exception:
                    pass


def install(main_window_uid, log=print):
    """메인 스레드에서, 메인 창이 만들어진 뒤에 부른다. 성공하면 True."""
    import AppKit
    import objc
    from webview.platforms.cocoa import BrowserView

    bv = BrowserView.instances[main_window_uid]
    win, wv = bv.window, bv.webview
    DRAG["win"], DRAG["wv"] = win, wv
    apply_style()

    host = type(wv)
    orig = host.mouseDown_

    def mouseDown_(self, event):
        w = self.window()
        if w is not None and w is DRAG["win"]:
            p = event.locationInWindow()
            x, y = p.x, self.frame().size.height - p.y  # 웹 좌표 (위에서부터)
            if _in_drag_area(x, y):
                if event.clickCount() >= 2:
                    _double_click(w)
                else:
                    w.performWindowDragWithEvent_(event)
                return
        orig(self, event)

    objc.classAddMethods(host, [objc.selector(mouseDown_, selector=b"mouseDown:", signature=b"v@:@")])

    def mark(fs):  # 화면에 알림: 보통 창(78pt) / 전체 화면(16pt)
        js = ("document.documentElement.classList.add('macwin');"
              f"document.body && document.body.classList.toggle('macfs', {'true' if fs else 'false'});"
              "window.GCT && GCT.reportDrag && GCT.reportDrag();")
        wv.evaluateJavaScript_completionHandler_(js, None)

    center = AppKit.NSNotificationCenter.defaultCenter()
    keep = []
    for name, fs in ((AppKit.NSWindowDidEnterFullScreenNotification, True),
                     (AppKit.NSWindowDidExitFullScreenNotification, False)):
        keep.append(center.addObserverForName_object_queue_usingBlock_(
            name, win, AppKit.NSOperationQueue.mainQueue(), lambda note, fs=fs: mark(fs)))
    DRAG["observers"] = keep
    mark(bool(win.styleMask() & AppKit.NSWindowStyleMaskFullScreen))
    log("window chrome on")
    return True


def state():
    """점검용: 창 모양과 신호등 자리 (창 좌표, 위에서부터)."""
    import AppKit
    win = DRAG.get("win")
    if win is None:
        return {}
    h = win.contentView().frame().size.height
    views = []
    for v in _titlebar_views(win):
        bg = None
        try:
            c = v.backgroundColor()
            bg = None if c is None else round(float(c.colorUsingColorSpace_(AppKit.NSColorSpace.sRGBColorSpace()).alphaComponent()), 2)
        except Exception:
            pass
        views.append([str(v.className()), bg])
    out = {"titlebar_views": views, "fullsize": bool(win.styleMask() & AppKit.NSWindowStyleMaskFullSizeContentView),
           "transparent": bool(win.titlebarAppearsTransparent()), "title_hidden": win.titleVisibility() == 1,
           "fullscreen": bool(win.styleMask() & AppKit.NSWindowStyleMaskFullScreen), "buttons": {}}
    for key, b in (("close", AppKit.NSWindowCloseButton), ("min", AppKit.NSWindowMiniaturizeButton),
                   ("zoom", AppKit.NSWindowZoomButton)):
        btn = win.standardWindowButton_(b)
        if btn is None or btn.superview() is None:
            continue
        r = btn.convertRect_toView_(btn.bounds(), None)
        out["buttons"][key] = [r.origin.x, h - r.origin.y - r.size.height, r.size.width, r.size.height,
                               bool(not btn.isHidden() and btn.window() is not None)]
    return out
