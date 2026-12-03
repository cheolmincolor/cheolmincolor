"""G-Save: 유튜브 영상을 원하는 화질로 받는 간단한 데스크톱 앱.

실행: python3 g_save.py
필요: pip3 install "yt-dlp[default]", deno (1080p 이상은 ffmpeg도 필요)
"""

import queue
import shutil
import threading
from pathlib import Path

BEST = "최고 화질"


# ---------- 화면과 상관없는 로직 (테스트 대상) ----------

def list_heights(info):
    """영상 정보에서 받을 수 있는 화질(세로 픽셀)을 높은 순으로 돌려준다."""
    heights = {
        f["height"]
        for f in info.get("formats") or []
        if f.get("height") and f.get("vcodec") not in (None, "none")
    }
    return sorted(heights, reverse=True)


def build_format(height, has_ffmpeg):
    """yt-dlp에 넘길 format 문자열을 만든다.

    ffmpeg가 있으면 영상과 음성을 따로 받아 합친다(고화질 가능).
    없으면 영상+음성이 이미 합쳐진 파일만 받는다(보통 720p 이하).
    """
    limit = f"[height<={height}]" if height else ""
    if has_ffmpeg:
        return f"bestvideo{limit}+bestaudio/best{limit}"
    return f"best{limit}[acodec!=none][vcodec!=none]/best{limit}"


def parse_quality(label):
    """'1080p' -> 1080, '최고 화질' -> None"""
    return None if label == BEST else int(label.rstrip("p"))


def has_ffmpeg():
    return shutil.which("ffmpeg") is not None


# 요즘 유튜브는 자바스크립트 실행기(deno 또는 node)가 있어야 영상을 내려준다.
BASE_OPTS = {
    "quiet": True,
    "no_warnings": True,
    "noprogress": True,
    "noplaylist": True,
    "js_runtimes": {"deno": {}, "node": {}},
}


# ---------- 화면 ----------

def main():
    import tkinter as tk
    from tkinter import filedialog, messagebox, ttk

    try:
        import yt_dlp
    except ImportError:
        root = tk.Tk()
        root.withdraw()
        messagebox.showerror(
            "G-Save",
            "yt-dlp가 설치되어 있지 않습니다.\n\n터미널에서 다음을 실행하세요:\npip3 install \"yt-dlp[default]\"",
        )
        return

    root = tk.Tk()
    root.title("G-Save")
    root.geometry("560x260")
    root.resizable(False, False)

    events = queue.Queue()  # 작업 스레드 -> 화면 스레드
    url_var = tk.StringVar()
    quality_var = tk.StringVar(value=BEST)
    folder_var = tk.StringVar(value=str(Path.home() / "Downloads"))
    status_var = tk.StringVar(value="유튜브 주소를 넣고 '화질 불러오기'를 누르세요.")

    pad = {"padx": 10, "pady": 6}
    frame = ttk.Frame(root)
    frame.pack(fill="both", expand=True, padx=8, pady=8)
    frame.columnconfigure(1, weight=1)

    ttk.Label(frame, text="주소").grid(row=0, column=0, sticky="w", **pad)
    url_entry = ttk.Entry(frame, textvariable=url_var)
    url_entry.grid(row=0, column=1, sticky="ew", **pad)
    load_btn = ttk.Button(frame, text="화질 불러오기")
    load_btn.grid(row=0, column=2, **pad)

    ttk.Label(frame, text="화질").grid(row=1, column=0, sticky="w", **pad)
    quality_box = ttk.Combobox(frame, textvariable=quality_var, values=[BEST], state="readonly")
    quality_box.grid(row=1, column=1, sticky="w", **pad)

    ttk.Label(frame, text="저장 폴더").grid(row=2, column=0, sticky="w", **pad)
    ttk.Entry(frame, textvariable=folder_var).grid(row=2, column=1, sticky="ew", **pad)

    def pick_folder():
        path = filedialog.askdirectory(initialdir=folder_var.get())
        if path:
            folder_var.set(path)

    ttk.Button(frame, text="바꾸기", command=pick_folder).grid(row=2, column=2, **pad)

    progress = ttk.Progressbar(frame, maximum=100)
    progress.grid(row=3, column=0, columnspan=3, sticky="ew", **pad)
    ttk.Label(frame, textvariable=status_var).grid(row=4, column=0, columnspan=3, sticky="w", **pad)
    download_btn = ttk.Button(frame, text="다운로드")
    download_btn.grid(row=5, column=2, sticky="e", **pad)

    def set_busy(busy):
        state = "disabled" if busy else "normal"
        load_btn.config(state=state)
        download_btn.config(state=state)

    # --- 작업 스레드에서 도는 일 ---
    def load_worker(url):
        try:
            with yt_dlp.YoutubeDL(BASE_OPTS) as ydl:
                info = ydl.extract_info(url, download=False)
            events.put(("loaded", info.get("title", ""), list_heights(info)))
        except Exception as e:
            events.put(("error", f"영상 정보를 불러오지 못했습니다: {e}"))

    def download_worker(url, height, folder):
        def hook(d):
            if d["status"] == "downloading":
                total = d.get("total_bytes") or d.get("total_bytes_estimate") or 0
                pct = d.get("downloaded_bytes", 0) * 100 / total if total else 0
                events.put(("progress", pct))
            elif d["status"] == "finished":
                events.put(("progress", 100))

        ff = has_ffmpeg()
        opts = {
            **BASE_OPTS,
            "format": build_format(height, ff),
            "outtmpl": str(Path(folder) / "%(title)s [%(height)sp].%(ext)s"),
            "progress_hooks": [hook],
        }
        if ff:
            opts["merge_output_format"] = "mp4"
        try:
            with yt_dlp.YoutubeDL(opts) as ydl:
                ydl.download([url])
            events.put(("done", folder))
        except Exception as e:
            events.put(("error", f"다운로드하지 못했습니다: {e}"))

    # --- 버튼 ---
    def on_load():
        url = url_var.get().strip()
        if not url:
            status_var.set("주소를 먼저 넣으세요.")
            return
        set_busy(True)
        status_var.set("영상 정보를 불러오는 중…")
        threading.Thread(target=load_worker, args=(url,), daemon=True).start()

    def on_download():
        url = url_var.get().strip()
        if not url:
            status_var.set("주소를 먼저 넣으세요.")
            return
        set_busy(True)
        progress["value"] = 0
        status_var.set("다운로드 중…")
        args = (url, parse_quality(quality_var.get()), folder_var.get())
        threading.Thread(target=download_worker, args=args, daemon=True).start()

    load_btn.config(command=on_load)
    download_btn.config(command=on_download)
    url_entry.bind("<Return>", lambda _e: on_load())

    # --- 작업 스레드의 소식을 화면에 반영 ---
    def poll():
        while not events.empty():
            kind, *data = events.get()
            if kind == "loaded":
                title, heights = data
                labels = [BEST] + [f"{h}p" for h in heights]
                quality_box.config(values=labels)
                quality_var.set(BEST)
                note = "" if has_ffmpeg() else "  (ffmpeg가 없어 고화질은 받을 수 없을 수 있습니다)"
                status_var.set(f"{title}{note}")
                set_busy(False)
            elif kind == "progress":
                progress["value"] = data[0]
            elif kind == "done":
                progress["value"] = 100
                status_var.set(f"완료: {data[0]}")
                set_busy(False)
            elif kind == "error":
                status_var.set(data[0])
                set_busy(False)
        root.after(100, poll)

    poll()
    root.mainloop()


if __name__ == "__main__":
    main()
