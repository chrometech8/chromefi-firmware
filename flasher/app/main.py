import datetime
import json
import os
import queue
import sys
import threading
from pathlib import Path
from tkinter import messagebox

import customtkinter as ctk
import requests

import flashing
import provisioning
import remote_firmware
import rts
import self_update
import theme

def app_dir() -> Path:
    if getattr(sys, "frozen", False):
        return Path(sys.executable).resolve().parent
    return Path(__file__).resolve().parent.parent


def resource_path(*parts) -> Path:
    base = Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parent))
    return base.joinpath(*parts)


def read_app_version() -> str:
    # build.ps1 bundles VERSION at the PyInstaller bundle's own root
    # (resource_path("VERSION")); in a dev run (not frozen) that resolves
    # under app/ instead, where VERSION doesn't live, so this also checks
    # app_dir()'s own non-frozen meaning (the repo's flasher/ folder,
    # where the real file is) -- same release.yml-driven VERSION file
    # esp32/openwrt already use, just read instead of auto-bumped here.
    for candidate in (resource_path("VERSION"), app_dir() / "VERSION"):
        try:
            return f"v{candidate.read_text(encoding='utf-8').strip()}"
        except OSError:
            continue
    return "v0.0.0-dev"


APP_VERSION = read_app_version()

FIRMWARE_DIR = app_dir() / "firmware"
LAST_CONFIG_PATH = app_dir() / "last_config.json"
RTS_LOG_DIR = app_dir() / "logs" / "rts"

TAB_ESP32 = "ESP32 Flash"
TAB_RTS = "Chromefi-rts tool"


class _FlashDone:
    def __init__(self, ok: bool):
        self.ok = ok


class _FlashProgress:
    def __init__(self, fraction: float):
        self.fraction = fraction


class _MacFound:
    def __init__(self, mac: str):
        self.mac = mac


class _SecretFound:
    def __init__(self, secret: str):
        self.secret = secret


class _FirmwareRefreshed:
    def __init__(self, fetched: int, error: str | None):
        self.fetched = fetched
        self.error = error


class _FlasherUpdateChecked:
    """Result of looking for a newer Flasher build after sign-in: `update` is
    find_newer_flasher()'s dict (or None when up to date), `error` a message
    if the check itself failed."""

    def __init__(self, update: dict | None, error: str | None = None):
        self.update = update
        self.error = error


class _UpdateProgress:
    def __init__(self, fraction: float):
        self.fraction = fraction


class _UpdateStaged:
    def __init__(self, staged_dir: Path | None, error: str | None):
        self.staged_dir = staged_dir
        self.error = error


class _SignedIn:
    def __init__(self, email: str | None, error: str | None = None, role: str = ""):
        self.email = email
        self.error = error
        self.role = role


class _RtsProgress:
    def __init__(self, fraction: float, stage: str | None = None):
        self.fraction = fraction
        self.stage = stage


class _RtsConfirm:
    """Worker -> UI: ask the technician to type the MAC. The worker blocks on
    `event` until the UI sets `confirmed` and the event."""

    def __init__(self, info: "rts.RouterInfo"):
        self.info = info
        self.confirmed = False
        self.event = threading.Event()


class _RtsDone:
    def __init__(self, result: str):
        self.result = result


class _LoginDialog(ctk.CTkToplevel):
    """Blocking modal: caller does `self.wait_window(dialog)` then reads
    `dialog.result` (None if cancelled, else an (email, password) tuple).
    A ChromeFi Manager account, not stored anywhere -- just used to
    authenticate this one session's firmware-list request."""

    def __init__(self, parent, heading="Sign in to check for updates"):
        super().__init__(parent)
        self.title("Sign in to ChromeFi Manager")
        self.geometry("360x220")
        self.resizable(False, False)
        self.configure(fg_color=theme.BG)
        self.result = None

        self.transient(parent)
        self.grab_set()

        ctk.CTkLabel(self, text=heading, font=ctk.CTkFont(theme.FONT_FAMILY, 13, "bold"),
                     text_color=theme.TEXT).pack(anchor="w", padx=20, pady=(20, 12))

        self.email_var = ctk.StringVar()
        self.password_var = ctk.StringVar()

        ctk.CTkLabel(self, text="Email", text_color=theme.TEXT_MUTED).pack(anchor="w", padx=20)
        email_entry = ctk.CTkEntry(self, textvariable=self.email_var, fg_color=theme.PANEL,
                                    border_color=theme.PANEL_BORDER)
        email_entry.pack(fill="x", padx=20, pady=(2, 10))

        ctk.CTkLabel(self, text="Password", text_color=theme.TEXT_MUTED).pack(anchor="w", padx=20)
        ctk.CTkEntry(self, textvariable=self.password_var, show="*", fg_color=theme.PANEL,
                     border_color=theme.PANEL_BORDER).pack(fill="x", padx=20, pady=(2, 16))

        buttons = ctk.CTkFrame(self, fg_color="transparent")
        buttons.pack(fill="x", padx=20)
        ctk.CTkButton(buttons, text="Cancel", fg_color=theme.PANEL, text_color=theme.TEXT_MUTED,
                      hover_color=theme.PANEL_BORDER, command=self._on_cancel).pack(side="right")
        ctk.CTkButton(buttons, text="Sign in", fg_color=theme.ACCENT, hover_color=theme.ACCENT_HOVER,
                      command=self._on_submit).pack(side="right", padx=(0, 8))

        self.protocol("WM_DELETE_WINDOW", self._on_cancel)
        email_entry.focus_set()
        self.bind("<Return>", lambda _event: self._on_submit())

    def _on_submit(self):
        email = self.email_var.get().strip()
        password = self.password_var.get()
        if email and password:
            self.result = (email, password)
            self.destroy()

    def _on_cancel(self):
        self.result = None
        self.destroy()


class _ConfirmMacDialog(ctk.CTkToplevel):
    """Blocking modal for the return-to-stock tool: the technician types the
    router's MAC to confirm wiping it. `result` is True only on a match."""

    def __init__(self, parent, info: "rts.RouterInfo", dry_run: bool):
        super().__init__(parent)
        self.title("Confirm return to stock")
        self.geometry("440x320")
        self.resizable(False, False)
        self.configure(fg_color=theme.BG)
        self.result = False
        self._mac = info.mac
        self.transient(parent)
        self.grab_set()

        heading = "Test run: nothing will be written" if dry_run else "This erases ChromeFi from this router"
        ctk.CTkLabel(self, text=heading, font=ctk.CTkFont(theme.FONT_FAMILY, 14, "bold"),
                     text_color=theme.TEXT if dry_run else theme.DANGER).pack(anchor="w", padx=20, pady=(18, 6))
        detail = (f"Router {info.mac}\nChromeFi {info.firmware_version or '?'}   license active\n\n")
        detail += ("The image is uploaded and tested, then removed. The license stays on this router."
                   if dry_run else
                   "Settings, rates, vouchers and sales data are lost. The license is freed in ChromeFi "
                   "Manager so it can be activated on another machine. The router comes back as COMFAST "
                   "stock at http://192.168.10.1 (admin/admin).")
        ctk.CTkLabel(self, text=detail, text_color=theme.TEXT_MUTED, justify="left", wraplength=400,
                     font=ctk.CTkFont(theme.FONT_FAMILY, 12)).pack(anchor="w", padx=20)

        ctk.CTkLabel(self, text=f"Type the router's MAC ({info.mac}) to continue",
                     text_color=theme.TEXT_MUTED).pack(anchor="w", padx=20, pady=(12, 2))
        self.mac_var = ctk.StringVar()
        entry = ctk.CTkEntry(self, textvariable=self.mac_var, fg_color=theme.PANEL,
                             border_color=theme.PANEL_BORDER, font=ctk.CTkFont(theme.MONO_FAMILY, 13))
        entry.pack(fill="x", padx=20, pady=(0, 14))

        buttons = ctk.CTkFrame(self, fg_color="transparent")
        buttons.pack(fill="x", padx=20)
        ctk.CTkButton(buttons, text="Cancel", fg_color=theme.PANEL, text_color=theme.TEXT_MUTED,
                      hover_color=theme.PANEL_BORDER, command=self.destroy).pack(side="right")
        self.ok_button = ctk.CTkButton(buttons, text="Test" if dry_run else "Return to stock",
                                       fg_color=theme.ACCENT if dry_run else theme.DANGER,
                                       hover_color=theme.ACCENT_HOVER if dry_run else "#dc2626", state="disabled",
                                       command=self._on_ok)
        self.ok_button.pack(side="right", padx=(0, 8))
        self.mac_var.trace_add("write", self._on_typed)
        self.bind("<Return>", lambda _event: self._on_ok())
        entry.focus_set()

    def _matches(self) -> bool:
        return self.mac_var.get().strip().lower().replace("-", ":") == self._mac

    def _on_typed(self, *_args):
        self.ok_button.configure(state="normal" if self._matches() else "disabled")

    def _on_ok(self):
        if self._matches():
            self.result = True
            self.destroy()


def make_card(parent, title, help_text=None):
    card = ctk.CTkFrame(parent, fg_color=theme.PANEL, border_width=1,
                         border_color=theme.PANEL_BORDER, corner_radius=10)
    card.pack(fill="x", pady=(0, 14))
    header = ctk.CTkFrame(card, fg_color="transparent")
    header.pack(fill="x", padx=14, pady=(12, 4))
    ctk.CTkLabel(header, text=title.upper(), font=ctk.CTkFont(theme.FONT_FAMILY, 11, "bold"),
                 text_color=theme.TEXT_MUTED).pack(side="left")
    if help_text:
        lbl = ctk.CTkLabel(header, text="?", font=ctk.CTkFont(theme.FONT_FAMILY, 11, "bold"),
                            text_color=theme.ACCENT, cursor="hand2")
        lbl.pack(side="left", padx=(6, 0))
        _Tooltip(lbl, help_text)
    body = ctk.CTkFrame(card, fg_color="transparent")
    body.pack(fill="x", padx=14, pady=(0, 14))
    return body


class _Tooltip:
    def __init__(self, widget, text):
        self.widget = widget
        self.text = text
        self.tip = None
        widget.bind("<Enter>", self._show)
        widget.bind("<Leave>", self._hide)

    def _show(self, _event=None):
        if self.tip is not None:
            return
        x = self.widget.winfo_rootx() + 16
        y = self.widget.winfo_rooty() + 16
        self.tip = ctk.CTkToplevel(self.widget)
        self.tip.wm_overrideredirect(True)
        self.tip.wm_geometry(f"+{x}+{y}")
        ctk.CTkLabel(self.tip, text=self.text, fg_color=theme.PANEL, text_color=theme.TEXT,
                     corner_radius=6, padx=10, pady=6, wraplength=240,
                     font=ctk.CTkFont(theme.FONT_FAMILY, 11)).pack()

    def _hide(self, _event=None):
        if self.tip is not None:
            self.tip.destroy()
            self.tip = None


class App(ctk.CTk):
    def __init__(self):
        super().__init__()
        ctk.set_appearance_mode("dark")

        self.title("ChromeFi Flasher")
        self.geometry("1080x700")
        self.minsize(960, 620)
        self.configure(fg_color=theme.BG)

        icon_path = resource_path("assets", "icon.ico")
        if icon_path.is_file():
            try:
                self.iconbitmap(str(icon_path))
            except Exception:
                pass

        self.log_queue: "queue.Queue" = queue.Queue()
        self.manifests = {}
        self.cancel_requested = False
        self.is_busy = False
        self.api_session = requests.Session()
        self.checking_updates = False
        # Set once a signed-in check finds a newer Flasher build:
        # {"version", "url", "notes"} (see self_update.find_newer_flasher).
        self.flasher_update = None
        self.updating_flasher = False
        # The Manager account this session signed in as (either tab), or
        # None, and its role (the rts tool needs admin or technician).
        self.signed_in_email = None
        self.signed_in_role = ""
        self.rts_busy = False
        # The 192.168.10.50 left on the PC after an rts flash (so stock's web
        # page opens over the cable), until the next run or the app closes.
        self.kept_stock_address = None

        self._build_header()
        self._build_body()
        self._load_last_config()

        failed = self_update.take_failed_update_message(app_dir())
        if failed:
            self.log(f"WARNING: {failed} Still running {APP_VERSION}. Move the ChromeFi Flasher "
                     "folder somewhere you can write to (e.g. Desktop or Documents) and try again.")

        self.after(120, self._drain_log_queue)
        self._scan_ports()
        self.protocol("WM_DELETE_WINDOW", self._on_app_close)

    def _on_app_close(self):
        if self.kept_stock_address is not None:
            self.kept_stock_address.release()
            self.kept_stock_address = None
        self.destroy()

    # ---------- layout ----------

    def _build_header(self):
        header = ctk.CTkFrame(self, fg_color=theme.PANEL, corner_radius=0, height=86)
        header.pack(fill="x", side="top")
        header.pack_propagate(False)

        left = ctk.CTkFrame(header, fg_color="transparent")
        left.pack(side="left", padx=20, pady=12)

        logo_path = resource_path("assets", "logo.png")
        if logo_path.is_file():
            from PIL import Image
            img = Image.open(logo_path)
            logo_img = ctk.CTkImage(light_image=img, dark_image=img, size=(48, 48))
            ctk.CTkLabel(left, image=logo_img, text="").pack(side="left", padx=(0, 12))

        titles = ctk.CTkFrame(left, fg_color="transparent")
        titles.pack(side="left")
        ctk.CTkLabel(titles, text="ChromeFi Flasher", font=ctk.CTkFont(theme.FONT_FAMILY, 20, "bold"),
                     text_color=theme.TEXT).pack(anchor="w")
        ctk.CTkLabel(titles, text="ChromeFi Provisioning Tool", font=ctk.CTkFont(theme.FONT_FAMILY, 12),
                     text_color=theme.TEXT_MUTED).pack(anchor="w")

        right = ctk.CTkFrame(header, fg_color="transparent")
        right.pack(side="right", padx=20)
        badge = ctk.CTkLabel(right, text=APP_VERSION, font=ctk.CTkFont(theme.FONT_FAMILY, 11, "bold"),
                              text_color=theme.ACCENT, fg_color=theme.ACCENT_SOFT, corner_radius=10,
                              padx=10, pady=4)
        badge.pack(side="right")
        # Hidden until a signed-in "Check for updates" finds a newer Flasher
        # build; then it sits right beside the version badge.
        self.update_app_button = ctk.CTkButton(
            right, text="", height=28, fg_color=theme.ACCENT, hover_color=theme.ACCENT_HOVER,
            font=ctk.CTkFont(theme.FONT_FAMILY, 12, "bold"), command=self._on_update_app_clicked,
        )

    def _build_body(self):
        tabs = ctk.CTkFrame(self, fg_color="transparent")
        tabs.pack(fill="x", padx=20, pady=(14, 0))
        self.tab_var = ctk.StringVar(value=TAB_ESP32)
        ctk.CTkSegmentedButton(
            tabs, values=[TAB_ESP32, TAB_RTS], variable=self.tab_var, command=self._on_tab_changed,
            font=ctk.CTkFont(theme.FONT_FAMILY, 13, "bold"), fg_color=theme.PANEL,
            selected_color=theme.ACCENT, selected_hover_color=theme.ACCENT_HOVER,
            unselected_color=theme.PANEL, unselected_hover_color=theme.PANEL_BORDER,
            text_color=theme.TEXT, height=34,
        ).pack(side="left")

        body = ctk.CTkFrame(self, fg_color=theme.BG)
        body.pack(fill="both", expand=True, padx=20, pady=(12, 16))
        body.grid_columnconfigure(0, minsize=360)
        body.grid_columnconfigure(1, weight=1)
        body.grid_rowconfigure(0, weight=1)

        # One left panel per tab in the same grid cell; the log is shared.
        self.esp32_panel = ctk.CTkScrollableFrame(body, fg_color=theme.BG, width=350)
        self.esp32_panel.grid(row=0, column=0, sticky="nsew", padx=(0, 16))
        self._build_left_panel(self.esp32_panel)

        self.rts_panel = ctk.CTkScrollableFrame(body, fg_color=theme.BG, width=350)
        self.rts_panel.grid(row=0, column=0, sticky="nsew", padx=(0, 16))
        self._build_rts_panel(self.rts_panel)
        self.rts_panel.grid_remove()

        right = ctk.CTkFrame(body, fg_color=theme.PANEL, border_width=1,
                              border_color=theme.PANEL_BORDER, corner_radius=10)
        right.grid(row=0, column=1, sticky="nsew")
        self._build_log_panel(right)

    def _build_left_panel(self, parent):
        ctk.CTkLabel(parent, text="ESP32 Flash", font=ctk.CTkFont(theme.FONT_FAMILY, 20, "bold"),
                     text_color=theme.TEXT).pack(anchor="w", pady=(0, 2))
        ctk.CTkLabel(parent, text="Flash chromefi-esp firmware to ESP32", font=ctk.CTkFont(theme.FONT_FAMILY, 12),
                     text_color=theme.TEXT_MUTED).pack(anchor="w", pady=(0, 14))

        # Firmware version
        body = make_card(parent, "Firmware Version", help_text="Precompiled firmware bundled with this flasher, "
                                                                  "or fetched from ChromeFi Manager. Drop new "
                                                                  "versions into the firmware/ folder manually too.")
        self.manifests = {m.label: m for m in flashing.list_firmware_versions(FIRMWARE_DIR)}
        labels = list(self.manifests.keys()) or ["No firmware found"]
        self.firmware_var = ctk.StringVar(value=labels[0])
        self.firmware_combo = ctk.CTkComboBox(body, values=labels, variable=self.firmware_var, state="readonly",
                                               fg_color=theme.BG, border_color=theme.PANEL_BORDER,
                                               button_color=theme.ACCENT, dropdown_fg_color=theme.PANEL)
        self.firmware_combo.pack(fill="x")
        self.check_updates_button = ctk.CTkButton(
            body, text="Check for updates (sign in)", fg_color=theme.ACCENT_SOFT, text_color=theme.ACCENT,
            hover_color=theme.PANEL_BORDER, command=self._on_check_updates_clicked,
        )
        self.check_updates_button.pack(fill="x", pady=(8, 0))

        # Serial port
        body = make_card(parent, "Serial Port")
        row = ctk.CTkFrame(body, fg_color="transparent")
        row.pack(fill="x")
        self.port_var = ctk.StringVar(value="")
        self.port_combo = ctk.CTkComboBox(row, values=[], variable=self.port_var, state="readonly",
                                           fg_color=theme.BG, border_color=theme.PANEL_BORDER,
                                           button_color=theme.ACCENT, dropdown_fg_color=theme.PANEL)
        self.port_combo.pack(side="left", fill="x", expand=True, padx=(0, 8))
        ctk.CTkButton(row, text="Scan", width=70, fg_color=theme.ACCENT_SOFT, text_color=theme.ACCENT,
                      hover_color=theme.PANEL_BORDER, command=self._scan_ports).pack(side="left")

        # Baud rate
        body = make_card(parent, "Flash Baud Rate")
        self.baud_var = ctk.StringVar(value="460800")
        ctk.CTkComboBox(body, values=["115200", "230400", "460800", "921600"], variable=self.baud_var,
                         state="readonly", fg_color=theme.BG, border_color=theme.PANEL_BORDER,
                         button_color=theme.ACCENT, dropdown_fg_color=theme.PANEL).pack(fill="x")

        # Device configuration - WiFi credentials are deliberately not
        # here: every unit joins the same network, so WIFI_SSID/
        # WIFI_PASSWORD are compiled into the firmware image itself
        # (esp32/pisowifi_coinslot/src/config.h) for the whole batch,
        # rather than typed in per device.
        body = make_card(parent, "Device Configuration",
                          help_text="Sent to the device over serial right after flashing, so the same "
                                    "firmware image works for every unit.")
        # 10.0.0.1 works with EVERY ESP32 firmware version, even where the
        # router has moved its LAN off 10.0.0.x to dodge a clashing upstream
        # (openwrt/rootfs/etc/pisowifi/lan-guard.sh):
        #  - v2.1.7+ firmware treats "10.0.0.1" (or "auto") as "use my DHCP
        #    gateway", which is always the router;
        #  - older firmware (v2.1.0 bundled here, v2.1.6) sends to 10.0.0.1
        #    literally, and the router redirects that address to itself.
        # Don't default to "auto": older firmware would try to reach a host
        # literally named "auto" and never pair.
        self.router_host_var = ctk.StringVar(value="10.0.0.1")
        self.router_port_var = ctk.StringVar(value="80")
        self.secret_var = ctk.StringVar()

        self._labeled_entry(body, "Router IP", self.router_host_var)
        self._labeled_entry(body, "Router API Port", self.router_port_var)
        self._labeled_entry(body, "Shared Secret (blank = generate a random one)", self.secret_var)
        # The secret the last provisioning run generated, so flashing the NEXT
        # unit doesn't silently reuse it (the field still shows it for
        # copying) - every unit should get its own.
        self._last_generated_secret = None

        self.provision_var = ctk.BooleanVar(value=True)
        ctk.CTkCheckBox(body, text="Provision device after flashing", variable=self.provision_var,
                         fg_color=theme.ACCENT, hover_color=theme.ACCENT_HOVER,
                         text_color=theme.TEXT_MUTED, font=ctk.CTkFont(theme.FONT_FAMILY, 12)).pack(
            anchor="w", pady=(6, 0))

        # Hardware pins - board revisions can wire these differently, so
        # they're provisioned over the same serial CFG: line as the network
        # settings above (and later reconfigurable from the admin
        # dashboard's Coinslot page too). Defaults match the VendoLabs
        # coinslot board's own silkscreen (coin=15, relay=2).
        body = make_card(parent, "Hardware Pins",
                          help_text="GPIO assignments for this specific board - check its silkscreen "
                                    "(e.g. VendoLabs boards print \"Coinslot Signal Pin\" / \"Relay "
                                    "Control Pin\" directly on the PCB).")
        self.coin_pin_var = ctk.StringVar(value="15")
        self.relay_pin_var = ctk.StringVar(value="2")

        self._labeled_entry(body, "Coin Pulse Pin", self.coin_pin_var)
        self._labeled_entry(body, "Relay Pin", self.relay_pin_var)

        # ESP32 identity - the device reports its own WiFi MAC right after
        # provisioning succeeds (see provisioning.py), so this is never
        # typed in by hand. Pair it into the admin dashboard's Coinslot
        # page with the Copy button below.
        body = make_card(parent, "ESP32 Identity",
                          help_text="The device's own WiFi MAC, reported automatically after "
                                    "provisioning. Copy it into the admin dashboard's Coinslot "
                                    "page to pair this unit with the router.")
        mac_row = ctk.CTkFrame(body, fg_color="transparent")
        mac_row.pack(fill="x")
        self.mac_var = ctk.StringVar(value="(flash to detect)")
        mac_entry = ctk.CTkEntry(mac_row, textvariable=self.mac_var, state="readonly",
                                  fg_color=theme.BG, border_color=theme.PANEL_BORDER,
                                  text_color=theme.TEXT, font=ctk.CTkFont(theme.MONO_FAMILY, 13))
        mac_entry.pack(side="left", fill="x", expand=True, padx=(0, 8))
        self.copy_mac_button = ctk.CTkButton(mac_row, text="Copy", width=60, state="disabled",
                                              fg_color=theme.ACCENT_SOFT, text_color=theme.ACCENT,
                                              hover_color=theme.PANEL_BORDER, command=self._on_copy_mac)
        self.copy_mac_button.pack(side="left")

        # Warning box
        warn = ctk.CTkFrame(parent, fg_color=theme.WARN_BG, border_width=1,
                             border_color=theme.WARN_BORDER, corner_radius=8)
        warn.pack(fill="x", pady=(0, 14))
        ctk.CTkLabel(warn, text="⚠  Do not interrupt the flashing process or disconnect the cable "
                                  "to avoid breaking the device.",
                     text_color=theme.WARN_TEXT, font=ctk.CTkFont(theme.FONT_FAMILY, 12),
                     wraplength=300, justify="left").pack(padx=12, pady=10, anchor="w")

        # Flash progress
        progress_row = ctk.CTkFrame(parent, fg_color="transparent")
        progress_row.pack(fill="x", pady=(0, 10))
        self.progress_bar = ctk.CTkProgressBar(progress_row, fg_color=theme.PANEL_BORDER,
                                                progress_color=theme.ACCENT)
        self.progress_bar.set(0)
        self.progress_bar.pack(side="left", fill="x", expand=True, padx=(0, 8))
        self.progress_label = ctk.CTkLabel(progress_row, text="", width=44,
                                            font=ctk.CTkFont(theme.FONT_FAMILY, 12, "bold"),
                                            text_color=theme.TEXT_MUTED)
        self.progress_label.pack(side="left")

        # Action buttons
        actions = ctk.CTkFrame(parent, fg_color="transparent")
        actions.pack(fill="x")
        self.flash_button = ctk.CTkButton(actions, text="⚡ Flash ESP32", height=42,
                                           font=ctk.CTkFont(theme.FONT_FAMILY, 14, "bold"),
                                           fg_color=theme.ACCENT, hover_color=theme.ACCENT_HOVER,
                                           command=self._on_flash_clicked)
        self.flash_button.pack(side="left", fill="x", expand=True, padx=(0, 8))
        self.cancel_button = ctk.CTkButton(actions, text="✕", width=42, height=42,
                                            fg_color=theme.PANEL, hover_color=theme.PANEL_BORDER,
                                            text_color=theme.TEXT_MUTED, state="disabled",
                                            command=self._on_cancel_clicked)
        self.cancel_button.pack(side="left")

    def _build_rts_panel(self, parent):
        ctk.CTkLabel(parent, text="Chromefi-rts tool", font=ctk.CTkFont(theme.FONT_FAMILY, 20, "bold"),
                     text_color=theme.TEXT).pack(anchor="w", pady=(0, 2))
        ctk.CTkLabel(parent, text="Return a ChromeFi router to COMFAST stock", wraplength=330, justify="left",
                     font=ctk.CTkFont(theme.FONT_FAMILY, 12), text_color=theme.TEXT_MUTED).pack(
            anchor="w", pady=(0, 14))

        body = make_card(parent, "ChromeFi Manager",
                         help_text="The stock image comes from ChromeFi Manager, and only for a router "
                                   "whose license is activated on it and active.")
        self.rts_signin_label = ctk.CTkLabel(body, text="Not signed in", text_color=theme.TEXT_MUTED,
                                             font=ctk.CTkFont(theme.FONT_FAMILY, 12), anchor="w")
        self.rts_signin_label.pack(fill="x")
        self.rts_signin_button = ctk.CTkButton(
            body, text="Sign in", fg_color=theme.ACCENT_SOFT, text_color=theme.ACCENT,
            hover_color=theme.PANEL_BORDER, command=self._on_rts_sign_in_clicked,
        )
        self.rts_signin_button.pack(fill="x", pady=(8, 0))

        body = make_card(parent, "Router",
                         help_text="Wire the PC to the router's LAN side, or join its WiFi after turning on "
                                   "System > Features & Access > SSH over WiFi on its admin page. The root "
                                   "password is used for this run only and never saved.")
        self.rts_host_var = ctk.StringVar(value="10.0.0.1")
        self.rts_password_var = ctk.StringVar()
        self._labeled_entry(body, "Router IP", self.rts_host_var)
        self._labeled_entry(body, "Root password", self.rts_password_var, show="*")
        self.rts_dry_run_var = ctk.BooleanVar(value=False)
        ctk.CTkCheckBox(body, text="Test only (check and upload, write nothing)", variable=self.rts_dry_run_var,
                        fg_color=theme.ACCENT, hover_color=theme.ACCENT_HOVER, text_color=theme.TEXT_MUTED,
                        font=ctk.CTkFont(theme.FONT_FAMILY, 12)).pack(anchor="w", pady=(10, 0))

        body = make_card(parent, "This Router")
        self.rts_info_var = ctk.StringVar(value="(checked when you start)")
        ctk.CTkLabel(body, textvariable=self.rts_info_var, text_color=theme.TEXT, justify="left", anchor="w",
                     wraplength=320, font=ctk.CTkFont(theme.MONO_FAMILY, 12)).pack(fill="x")

        warn = ctk.CTkFrame(parent, fg_color=theme.WARN_BG, border_width=1,
                            border_color=theme.WARN_BORDER, corner_radius=8)
        warn.pack(fill="x", pady=(0, 14))
        ctk.CTkLabel(warn, text="\u26a0  This wipes ChromeFi: license, settings, rates, vouchers and sales. "
                                "Do not power off the router while it flashes.",
                     text_color=theme.WARN_TEXT, font=ctk.CTkFont(theme.FONT_FAMILY, 12),
                     wraplength=300, justify="left").pack(padx=12, pady=10, anchor="w")

        progress_row = ctk.CTkFrame(parent, fg_color="transparent")
        progress_row.pack(fill="x", pady=(0, 4))
        self.rts_progress_bar = ctk.CTkProgressBar(progress_row, fg_color=theme.PANEL_BORDER,
                                                   progress_color=theme.ACCENT)
        self.rts_progress_bar.set(0)
        self.rts_progress_bar.pack(side="left", fill="x", expand=True, padx=(0, 8))
        self.rts_progress_label = ctk.CTkLabel(progress_row, text="", width=44,
                                               font=ctk.CTkFont(theme.FONT_FAMILY, 12, "bold"),
                                               text_color=theme.TEXT_MUTED)
        self.rts_progress_label.pack(side="left")
        self.rts_stage_label = ctk.CTkLabel(parent, text="", anchor="w", text_color=theme.TEXT_MUTED,
                                            font=ctk.CTkFont(theme.FONT_FAMILY, 12))
        self.rts_stage_label.pack(fill="x", pady=(0, 8))

        self.rts_button = ctk.CTkButton(parent, text="Return to stock", height=42,
                                        font=ctk.CTkFont(theme.FONT_FAMILY, 14, "bold"),
                                        fg_color=theme.ACCENT, hover_color=theme.ACCENT_HOVER,
                                        command=self._on_rts_clicked)
        self.rts_button.pack(fill="x")

    def _labeled_entry(self, parent, label, var, show=None):
        ctk.CTkLabel(parent, text=label, font=ctk.CTkFont(theme.FONT_FAMILY, 11),
                     text_color=theme.TEXT_MUTED).pack(anchor="w", pady=(8, 2))
        entry_kwargs = {"show": show} if show else {}
        ctk.CTkEntry(parent, textvariable=var, fg_color=theme.BG, border_color=theme.PANEL_BORDER,
                     text_color=theme.TEXT, **entry_kwargs).pack(fill="x")

    def _build_log_panel(self, parent):
        header = ctk.CTkFrame(parent, fg_color="transparent")
        header.pack(fill="x", padx=16, pady=(14, 8))
        ctk.CTkLabel(header, text="Output Log", font=ctk.CTkFont(theme.FONT_FAMILY, 14, "bold"),
                     text_color=theme.TEXT).pack(side="left")
        ctk.CTkButton(header, text="Clear", width=60, fg_color=theme.PANEL, hover_color=theme.PANEL_BORDER,
                      text_color=theme.TEXT_MUTED, command=self._clear_log).pack(side="right")

        self.log_box = ctk.CTkTextbox(parent, fg_color=theme.LOG_BG, text_color=theme.LOG_TEXT,
                                       font=ctk.CTkFont(theme.MONO_FAMILY, 12), wrap="word",
                                       corner_radius=8)
        self.log_box.pack(fill="both", expand=True, padx=16, pady=(0, 16))
        self.log_box.configure(state="disabled")

    # ---------- actions ----------

    def _scan_ports(self):
        ports = flashing.list_serial_ports()
        labels = [label for label, _device in ports]
        self._port_devices = {label: device for label, device in ports}
        self.port_combo.configure(values=labels)
        if labels:
            self.port_var.set(labels[0])
        self.log(f"Found {len(labels)} port(s): " + (", ".join(d for _l, d in ports) if ports else "none"))

    def log(self, text):
        self.log_queue.put(text)

    def _clear_log(self):
        self.log_box.configure(state="normal")
        self.log_box.delete("1.0", "end")
        self.log_box.configure(state="disabled")

    def _drain_log_queue(self):
        try:
            while True:
                item = self.log_queue.get_nowait()
                if isinstance(item, _FlashDone):
                    self._on_flash_finished(item.ok)
                elif isinstance(item, _FlashProgress):
                    self._set_progress(item.fraction)
                elif isinstance(item, _MacFound):
                    self.mac_var.set(item.mac)
                    self.copy_mac_button.configure(state="normal")
                elif isinstance(item, _SecretFound):
                    self.secret_var.set(item.secret)
                    self._last_generated_secret = item.secret
                elif isinstance(item, _FirmwareRefreshed):
                    self._on_firmware_refreshed(item.fetched, item.error)
                elif isinstance(item, _FlasherUpdateChecked):
                    self._on_flasher_update_checked(item.update, item.error)
                elif isinstance(item, _UpdateProgress):
                    self.update_app_button.configure(text=f"Downloading... {round(item.fraction * 100)}%")
                elif isinstance(item, _UpdateStaged):
                    self._on_update_staged(item.staged_dir, item.error)
                elif isinstance(item, _SignedIn):
                    self._on_signed_in(item.email, item.error, item.role)
                elif isinstance(item, _RtsProgress):
                    self._set_rts_progress(item.fraction, item.stage)
                elif isinstance(item, _RtsConfirm):
                    self._on_rts_confirm(item)
                elif isinstance(item, _RtsDone):
                    self._on_rts_finished(item.result)
                else:
                    self.log_box.configure(state="normal")
                    self.log_box.insert("end", str(item) + "\n")
                    self.log_box.see("end")
                    self.log_box.configure(state="disabled")
        except queue.Empty:
            pass
        self.after(120, self._drain_log_queue)

    def _set_busy(self, busy):
        self.is_busy = busy
        self.flash_button.configure(state="disabled" if busy else "normal",
                                     text="Flashing..." if busy else "⚡ Flash ESP32")
        self.cancel_button.configure(state="normal" if busy else "disabled")

    def _set_progress(self, fraction):
        self.progress_bar.set(max(0.0, min(1.0, fraction)))
        self.progress_label.configure(text=f"{round(fraction * 100)}%")

    def _on_copy_mac(self):
        mac = self.mac_var.get()
        if not mac or mac == "(flash to detect)":
            return
        self.clipboard_clear()
        self.clipboard_append(mac)
        self.log(f"Copied {mac} to clipboard.")

    def _on_cancel_clicked(self):
        self.cancel_requested = True
        self.log("Cancel requested - finishing current step safely...")

    def _on_check_updates_clicked(self):
        if self.checking_updates:
            return
        dialog = _LoginDialog(self)
        self.wait_window(dialog)
        if dialog.result is None:
            return
        email, password = dialog.result

        self.checking_updates = True
        self.check_updates_button.configure(state="disabled", text="Checking...")
        self.log(f"Signing in as {email} to check for updates...")
        thread = threading.Thread(target=self._check_updates_worker, args=(email, password), daemon=True)
        thread.start()

    def _check_updates_worker(self, email, password):
        try:
            remote_firmware.login(self.api_session, email, password)
            self.log_queue.put(_SignedIn(email, role=remote_firmware.session_role(self.api_session)))
            fetched = remote_firmware.fetch_and_cache_esp32_firmware(self.api_session, FIRMWARE_DIR)
            self.log_queue.put(_FirmwareRefreshed(fetched, None))
        except remote_firmware.LoginError as exc:
            self.log_queue.put(_FirmwareRefreshed(0, str(exc)))
            return
        except requests.RequestException as exc:
            self.log_queue.put(_FirmwareRefreshed(0, f"Could not fetch firmware list ({exc})."))
            return

        # Same signed-in session: is there a newer build of this app too?
        # Checked separately so a problem here never hides the firmware result.
        try:
            update = self_update.find_newer_flasher(self.api_session, APP_VERSION)
            self.log_queue.put(_FlasherUpdateChecked(update))
        except (requests.RequestException, ValueError) as exc:
            self.log_queue.put(_FlasherUpdateChecked(None, f"Could not check for a newer Flasher ({exc})."))

    def _on_flasher_update_checked(self, update, error):
        if error:
            self.log(f"WARNING: {error}")
            return
        if update is None:
            self.log(f"ChromeFi Flasher {APP_VERSION} is the latest version.")
            return
        self.flasher_update = update
        label = f"Update to v{update['version']}"
        self.log(f"A new ChromeFi Flasher is available: v{update['version']} (you have {APP_VERSION}). "
                 f'Click "{label}" at the top right to install it.')
        self.update_app_button.configure(text=f"\u2b06 {label}", state="normal")
        self.update_app_button.pack(side="right", padx=(0, 10))

    def _on_update_app_clicked(self):
        update = self.flasher_update
        if update is None or self.updating_flasher:
            return
        if self.is_busy:
            messagebox.showinfo("ChromeFi Flasher", "Wait for the current flash to finish, then update.")
            return
        if not self_update.is_packaged():
            self.log("Self-update only works in the packaged Flasher app, not when running from source.")
            return
        if not self_update.app_folder_is_writable(app_dir()):
            messagebox.showerror(
                "ChromeFi Flasher",
                f"Can't update: this folder isn't writable.\n\n{app_dir()}\n\nMove the ChromeFi Flasher "
                "folder somewhere you can write to (e.g. Desktop or Documents), or run it as administrator, "
                "then try again.",
            )
            return
        notes = (update.get("notes") or "").strip()
        if len(notes) > 600:
            notes = notes[:600].rstrip() + "\n..."
        prompt = (f"Update ChromeFi Flasher from {APP_VERSION} to v{update['version']}?\n\n"
                  "The Flasher will close, install the update, and reopen by itself. "
                  "Your downloaded firmware and saved settings are kept.")
        if notes:
            prompt += f"\n\nWhat's new:\n{notes}"
        if not messagebox.askyesno("Update ChromeFi Flasher", prompt):
            return

        self.updating_flasher = True
        self.flash_button.configure(state="disabled")
        self.check_updates_button.configure(state="disabled")
        self.update_app_button.configure(state="disabled", text="Downloading... 0%")
        self.log(f"Downloading ChromeFi Flasher v{update['version']}...")
        threading.Thread(target=self._update_app_worker, args=(update["url"],), daemon=True).start()

    def _update_app_worker(self, url):
        try:
            staged = self_update.download_and_stage(
                self.api_session, url, progress_fn=lambda f: self.log_queue.put(_UpdateProgress(f)))
            self.log_queue.put(_UpdateStaged(staged, None))
        except (requests.RequestException, RuntimeError, OSError) as exc:
            self.log_queue.put(_UpdateStaged(None, str(exc)))

    def _on_update_staged(self, staged_dir, error):
        if error:
            self.updating_flasher = False
            self.flash_button.configure(state="normal")
            self.check_updates_button.configure(state="normal")
            self.update_app_button.configure(state="normal",
                                             text=f"\u2b06 Update to v{self.flasher_update['version']}")
            self.log(f"ERROR: Flasher update failed: {error}")
            return
        self.update_app_button.configure(text="Installing...")
        self.log("Update downloaded. Closing to install it - the Flasher will reopen by itself.")
        try:
            self_update.launch_updater_and_exit_soon(staged_dir, app_dir())
        except OSError as exc:
            self.updating_flasher = False
            self.log(f"ERROR: could not start the updater: {exc}")
            return
        self.after(600, self._exit_for_update)

    def _exit_for_update(self):
        """Ends the process for good: the updater copies the new files only
        once this PID is gone, and a leftover thread or open port must not
        keep it alive after the window closes."""
        try:
            if self.kept_stock_address is not None:
                self.kept_stock_address.release()
            self.destroy()
        finally:
            os._exit(0)

    def _on_firmware_refreshed(self, fetched, error):
        self.checking_updates = False
        self.check_updates_button.configure(state="normal", text="Check for updates (sign in)")
        if error:
            self.log(f"ERROR: {error}")
            return

        if fetched:
            self.log(f"Fetched {fetched} new firmware version(s) from ChromeFi Manager.")
        else:
            self.log("No new firmware versions available -- already up to date.")

        previous_selection = self.firmware_var.get()
        self.manifests = {m.label: m for m in flashing.list_firmware_versions(FIRMWARE_DIR)}
        labels = list(self.manifests.keys()) or ["No firmware found"]
        self.firmware_combo.configure(values=labels)
        self.firmware_var.set(previous_selection if previous_selection in self.manifests else labels[0])

    def _on_flash_clicked(self):
        if self.is_busy:
            return
        if self.rts_busy:
            self.log("ERROR: wait for the return-to-stock run to finish.")
            return

        manifest = self.manifests.get(self.firmware_var.get())
        if manifest is None:
            self.log("ERROR: no firmware selected.")
            return

        port_label = self.port_var.get()
        port = self._port_devices.get(port_label)
        if not port:
            self.log("ERROR: no serial port selected.")
            return

        baud = self.baud_var.get()
        do_provision = self.provision_var.get()
        cfg = dict(
            router_host=self.router_host_var.get(),
            router_port=self.router_port_var.get(),
            # Blank again if it's just the secret generated for the previous
            # unit, so this one gets a fresh random secret of its own.
            shared_secret="" if self.secret_var.get() == self._last_generated_secret else self.secret_var.get(),
            coin_pin=self.coin_pin_var.get(),
            relay_pin=self.relay_pin_var.get(),
        )

        if do_provision and not cfg["router_host"]:
            self.log("ERROR: Router IP is required to provision the device "
                      "(or uncheck 'Provision device after flashing').")
            return

        if do_provision:
            pin_fields = ["coin_pin", "relay_pin"]
            for field in pin_fields:
                if not cfg[field].isdigit():
                    self.log(f"ERROR: {field.replace('_', ' ')} must be a GPIO number (0-39).")
                    return

        self._save_last_config(cfg)
        self.cancel_requested = False
        self._set_busy(True)
        self._set_progress(0.0)
        self.mac_var.set("(flash to detect)")
        self.copy_mac_button.configure(state="disabled")
        self._clear_log()

        thread = threading.Thread(target=self._flash_worker, args=(manifest, port, baud, do_provision, cfg),
                                   daemon=True)
        thread.start()

    def _flash_worker(self, manifest, port, baud, do_provision, cfg):
        self.log(f"=== Flashing {manifest.label} on {port} @ {baud} baud ===")
        ok = flashing.flash_firmware(
            manifest, port, baud, self.log, is_cancelled=lambda: self.cancel_requested,
            progress_fn=lambda f: self.log_queue.put(_FlashProgress(f)),
        )

        if ok and do_provision and not self.cancel_requested:
            self.log("=== Provisioning device ===")
            ok = provisioning.provision_device(
                port, cfg["router_host"], cfg["router_port"], cfg["shared_secret"],
                cfg["coin_pin"], cfg["relay_pin"],
                self.log,
                mac_fn=lambda m: self.log_queue.put(_MacFound(m)),
                secret_fn=lambda s: self.log_queue.put(_SecretFound(s)),
            )

        self.log_queue.put(_FlashDone(ok))

    def _on_flash_finished(self, ok):
        self._set_busy(False)
        self.log("=== Done: SUCCESS ===" if ok else "=== Done: FAILED ===")

    # ---------- Chromefi-rts tool ----------

    def _on_tab_changed(self, value):
        if value == TAB_RTS:
            self.esp32_panel.grid_remove()
            self.rts_panel.grid()
        else:
            self.rts_panel.grid_remove()
            self.esp32_panel.grid()

    def _on_rts_sign_in_clicked(self):
        if self.rts_busy:
            return
        dialog = _LoginDialog(self, heading="Sign in to use the Chromefi-rts tool")
        self.wait_window(dialog)
        if dialog.result is None:
            return
        email, password = dialog.result
        self.rts_signin_button.configure(state="disabled", text="Signing in...")
        self.log(f"Signing in as {email}...")
        threading.Thread(target=self._rts_sign_in_worker, args=(email, password), daemon=True).start()

    def _rts_sign_in_worker(self, email, password):
        try:
            remote_firmware.login(self.api_session, email, password)
            self.log_queue.put(_SignedIn(email, role=remote_firmware.session_role(self.api_session)))
        except remote_firmware.LoginError as exc:
            self.log_queue.put(_SignedIn(None, str(exc)))

    def _on_signed_in(self, email, error, role=""):
        if not self.rts_busy:
            self.rts_signin_button.configure(state="normal",
                                             text="Sign in again" if (email or self.signed_in_email) else "Sign in")
        if error:
            self.log(f"ERROR: {error}")
            return
        self.signed_in_email = email
        self.signed_in_role = role
        if role in rts.STOCK_ROLES:
            self.rts_signin_label.configure(text=f"Signed in as {email} ({role})", text_color=theme.SUCCESS)
        else:
            self.rts_signin_label.configure(
                text=f"Signed in as {email} ({role or 'role unknown'}): the rts tool needs an admin or "
                     "technician account", text_color=theme.WARN_TEXT)
        self.log(f"Signed in to ChromeFi Manager as {email}{f' ({role})' if role else ''}.")

    def _set_rts_progress(self, fraction, stage=None):
        fraction = max(0.0, min(1.0, fraction))
        self.rts_progress_bar.set(fraction)
        self.rts_progress_label.configure(text=f"{round(fraction * 100)}%")
        if stage is not None:
            self.rts_stage_label.configure(text=stage)

    def _on_rts_clicked(self):
        if self.rts_busy:
            return
        if self.is_busy or self.updating_flasher:
            self.log("ERROR: wait for the ESP32 flash (or the Flasher update) to finish.")
            return
        if not self.signed_in_email:
            self.log("ERROR: sign in to ChromeFi Manager first (Chromefi-rts tool > Sign in).")
            return
        if self.signed_in_role not in rts.STOCK_ROLES:
            self.log(f"ERROR: {self.signed_in_email} is not an admin or technician account. Only those can "
                     "use the Chromefi-rts tool; sign in with one.")
            return
        host = self.rts_host_var.get().strip()
        password = self.rts_password_var.get()
        if not host or not password:
            self.log("ERROR: enter the router IP and its root password.")
            return
        dry_run = self.rts_dry_run_var.get()
        self.rts_busy = True
        self.rts_button.configure(state="disabled", text="Working...")
        self.rts_signin_button.configure(state="disabled")
        self.flash_button.configure(state="disabled")
        self.rts_info_var.set("(checking...)")
        self._set_rts_progress(0.0, "")
        self._clear_log()
        threading.Thread(target=self._rts_worker, args=(host, password, dry_run), daemon=True).start()

    def _on_rts_confirm(self, request):
        info = request.info
        self.rts_info_var.set(
            f"MAC       {info.mac}\nChromeFi  {info.firmware_version or '?'}\nLicense   active "
            f"(device {info.device_id})")
        dialog = _ConfirmMacDialog(self, info, self.rts_dry_run_var.get())
        self.wait_window(dialog)
        request.confirmed = dialog.result
        request.event.set()

    def _rts_worker(self, host, password, dry_run):
        lines = []
        unit = "unknown"

        def say(text):
            lines.append(text)
            self.log(text)

        def stage(fraction, text):
            self.log_queue.put(_RtsProgress(fraction, text))

        result = "failed"
        cli = None
        stock_address = None
        keep_address = False
        try:
            if self.kept_stock_address is not None:
                kept, self.kept_stock_address = self.kept_stock_address, None
                kept.release(wait=20)
            say(f"=== Chromefi-rts tool{' (test only)' if dry_run else ''}: {host} ===")
            stage(0.02, "Connecting over SSH...")
            cli, host = rts.connect(host, password, log=say)
            say(f"Connected as root@{host}.")
            pc = rts.inspect_pc(cli, remote_firmware.DEFAULT_API_BASE, log=say)

            stage(0.05, "Checking the router...")
            info = rts.inspect_router(cli)
            unit = info.mac.replace(":", "").upper()
            say(f"   board {info.board}   MAC {info.mac}   firmware {info.release} "
                f"(ChromeFi {info.firmware_version or '?'})")
            say(f"   flash: {info.flash}")
            say(f"   u-boot md5 {info.uboot_md5}   ART md5 {info.art_md5}  (both stay as they are)")
            say(f"   MemAvailable {info.mem_available_kb // 1024} MB")
            if pc.wifi:
                say(f"   This PC is on the router's WiFi ({pc.alias}). After the flash it joins stock's own "
                    f"open WiFi, {rts.stock_ssid(info.mac)}, to check the unit.")

            stage(0.10, "Checking the license with ChromeFi Manager...")
            say(f"Asking ChromeFi Manager for the stock image (license device {info.device_id})...")
            data = rts.fetch_stock_image(self.api_session, remote_firmware.DEFAULT_API_BASE,
                                         info.license_key, info.device_id)
            sha = rts.check_image(data)
            say(f"   License active. Stock image {len(data)} bytes, SHA-256 {sha}: OK")
            need_kb = len(data) // 1024 + 2048
            if info.mem_available_kb < need_kb:
                raise rts.RtsError(f"Not enough free RAM on the router ({info.mem_available_kb} KB, need "
                                   f"{need_kb} KB). Reboot it and retry.")

            stage(0.15, "Waiting for you to confirm...")
            request = _RtsConfirm(info)
            self.log_queue.put(request)
            request.event.wait()
            if not request.confirmed:
                say("Cancelled: nothing was changed.")
                result = "cancelled"
                return

            if not dry_run and not pc.wifi:
                # Asked now, while the technician is at the PC for the UAC
                # prompt; applied only once the flash has started. Not over
                # WiFi: stock's own WiFi hands out addresses itself.
                stage(0.15, "Preparing this PC to reach stock at 192.168.10.1...")
                stock_address = rts.prepare_stock_address(pc, say)

            stage(0.15, "Uploading the stock image...")
            say(f"Uploading to {rts.REMOTE_PATH}...")
            test = rts.upload_and_test(cli, data, sha,
                                       lambda f: self.log_queue.put(_RtsProgress(0.15 + 0.25 * f)))
            say("   SHA-256 on the router: OK")
            say(f"   sysupgrade -T -F -n: {test}")

            if dry_run:
                rts.remove_upload(cli)
                say("=== Test only: every check passed. Nothing was written; the upload was removed. ===")
                stage(1.0, "Test passed. Nothing was written.")
                result = "dry-run"
                return

            stage(0.40, "Freeing the license in ChromeFi Manager...")
            try:
                rts.release_license(self.api_session, remote_firmware.DEFAULT_API_BASE,
                                    info.license_key, info.device_id)
            except rts.RtsError:
                rts.remove_upload(cli)
                raise
            say(f"   License freed in ChromeFi Manager (it was on device {info.device_id}); it can be "
                "activated on another machine.")

            stage(0.40, "Flashing. Do not power off the router.")
            say("Flashing (sysupgrade -F -n). Do not power off the router.")
            try:
                rts.start_flash(cli)
            except Exception as exc:
                raise rts.RtsError(
                    f"Could not start the flash ({exc}). The license was already freed, but this router may "
                    "still run ChromeFi: check it, and re-activate its license on its admin page if it does.") from None
            cli = None
            added = stock_address.go(say) if stock_address is not None else False
            can_reach = pc.wifi or pc.adapter_has_stock_ip or added
            say(f"Waiting up to {rts.WAIT_SECONDS} s for stock at {rts.STOCK_IP}...")
            result = rts.wait_for_stock(
                info.mac, pc, can_reach, say, lambda f: self.log_queue.put(_RtsProgress(0.40 + 0.60 * f)))
            if result == "ok":
                say("=== Done: the router is on COMFAST stock (http://192.168.10.1, admin/admin). ===")
                say("Stock formats its settings area on first boot; leave it powered for another minute.")
                stage(1.0, "Done: back on COMFAST stock.")
            else:
                stage(1.0, "Flashed, but not confirmed. See the log.")
            keep_address = added and stock_address.keep(say)
        except rts.RtsError as exc:
            say(f"STOP: {exc}")
            stage(0.0, "Stopped. See the log.")
        except Exception as exc:  # paramiko/network surprises: report, never crash the app
            say(f"STOP: unexpected error: {exc}")
            stage(0.0, "Stopped. See the log.")
        finally:
            if cli is not None:
                cli.close()
            if keep_address:
                self.kept_stock_address = stock_address
            elif stock_address is not None:
                stock_address.release()
            self._save_rts_log(unit, result, lines)
            self.log_queue.put(_RtsDone(result))

    def _save_rts_log(self, unit, result, lines):
        try:
            RTS_LOG_DIR.mkdir(parents=True, exist_ok=True)
            stamp = datetime.datetime.now().strftime("%Y%m%d-%H%M%S")
            path = RTS_LOG_DIR / f"{unit}-{stamp}-{result}.log"
            path.write_text("\n".join(lines) + "\n", encoding="utf-8")
            self.log(f"Log saved: {path}")
        except OSError as exc:
            self.log(f"WARNING: could not save the log ({exc}).")

    def _on_rts_finished(self, result):
        self.rts_busy = False
        self.rts_button.configure(state="normal", text="Return to stock")
        self.rts_signin_button.configure(state="normal")
        if not self.is_busy and not self.updating_flasher:
            self.flash_button.configure(state="normal")
        if result not in ("ok", "dry-run", "cancelled"):
            self.rts_info_var.set(self.rts_info_var.get().replace("(checking...)", "(not checked)"))

    # ---------- persistence ----------

    def _load_last_config(self):
        if not LAST_CONFIG_PATH.is_file():
            return
        try:
            data = json.loads(LAST_CONFIG_PATH.read_text(encoding="utf-8"))
        except Exception:
            return
        saved_host = data.get("router_host", self.router_host_var.get())
        # A short-lived build saved "auto" here; older firmware can't use it
        # (see the router_host_var comment), so fall back to 10.0.0.1.
        self.router_host_var.set("10.0.0.1" if saved_host == "auto" else saved_host)
        self.router_port_var.set(data.get("router_port", self.router_port_var.get()))
        self.coin_pin_var.set(data.get("coin_pin", self.coin_pin_var.get()))
        self.relay_pin_var.set(data.get("relay_pin", self.relay_pin_var.get()))

    def _save_last_config(self, cfg):
        # Pins carry over between units from the same board batch; the
        # shared secret is deliberately not persisted here.
        try:
            LAST_CONFIG_PATH.write_text(json.dumps({
                "router_host": cfg["router_host"],
                "router_port": cfg["router_port"],
                "coin_pin": cfg["coin_pin"],
                "relay_pin": cfg["relay_pin"],
            }), encoding="utf-8")
        except Exception:
            pass


def main():
    app = App()
    app.mainloop()


if __name__ == "__main__":
    main()
