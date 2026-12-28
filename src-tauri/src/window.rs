//! Główne okno: tworzenie, pokazanie po narysowaniu i kolor paska tytułu.

use std::thread;
use std::time::{Duration, Instant};

use tauri::plugin::TauriPlugin;
use tauri::webview::Color;
use tauri::{App, AppHandle, Manager, Theme, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent, Wry};
use tauri_plugin_window_state::StateFlags;

use crate::paths;

const LABEL: &str = "main";
/// Błąd „żądane zasoby są w użyciu”: przeglądarka po poprzednim oknie trzyma jeszcze folder danych.
const BUSY: &str = "0x800700AA";
/// Tyle czekamy, aż go zwolni. Zwykle trwa to ułamek sekundy, ale po nagle zabitej aplikacji,
/// na mocno obciążonym komputerze, zdarzało się 11 sekund.
const PATIENCE: Duration = Duration::from_secs(20);

/// Te same kolory co `--bg-side` i `--text-2` w app.css.
struct Palette {
    background: (u8, u8, u8),
    text: (u8, u8, u8),
}

fn palette(theme: Theme) -> Palette {
    match theme {
        Theme::Dark => Palette { background: (0x1a, 0x18, 0x15), text: (0xb3, 0xaa, 0x9d) },
        _ => Palette { background: (0xf3, 0xef, 0xe8), text: (0x6b, 0x64, 0x5a) },
    }
}

/// Zapamiętuje rozmiar i położenie okna. Widoczność pomijamy, bo okno pokazujemy sami.
pub fn state_plugin() -> TauriPlugin<Wry> {
    let mut plugin = tauri_plugin_window_state::Builder::default()
        .with_state_flags(StateFlags::SIZE | StateFlags::POSITION | StateFlags::MAXIMIZED);
    if let Some(dir) = paths::override_dir() {
        plugin = plugin.with_filename(dir.join("window.json").to_string_lossy());
    }
    plugin.build()
}

fn builder(app: &App) -> WebviewWindowBuilder<'_, Wry, App> {
    let builder = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::default())
        .title("Wrapped llama")
        .inner_size(1180.0, 800.0)
        .min_inner_size(560.0, 420.0)
        // Pliki upuszczone na okno odbiera interfejs, a nie Tauri.
        .disable_drag_drop_handler()
        .visible(false);
    match paths::override_dir() {
        // Kopia testowa nie zabiera fokusu temu, kto akurat pracuje przy komputerze.
        Some(dir) => builder.data_directory(dir.join("webview")).focused(false),
        None => builder,
    }
}

pub fn create(app: &App) -> tauri::Result<()> {
    let deadline = Instant::now() + PATIENCE;
    let window = loop {
        match builder(app).build() {
            Err(error) if error.to_string().contains(BUSY) && Instant::now() < deadline => {
                thread::sleep(Duration::from_millis(250));
            }
            result => break result?,
        }
    };
    paint(&window, window.theme().unwrap_or(Theme::Light));

    let painted = window.clone();
    window.on_window_event(move |event| {
        if let WindowEvent::ThemeChanged(theme) = event {
            paint(&painted, *theme);
        }
    });

    // Gdyby interfejs się nie wczytał, okno i tak ma się pojawić.
    let app = app.handle().clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_secs(4)).await;
        show(&app);
    });
    Ok(())
}

fn paint(window: &WebviewWindow, theme: Theme) {
    let Palette { background: (r, g, b), text } = palette(theme);
    // Tło okna przed wczytaniem interfejsu, żeby nie mignęło na biało.
    let _ = window.set_background_color(Some(Color(r, g, b, 255)));
    #[cfg(windows)]
    title_bar::set_colors(window, (r, g, b), text);
    #[cfg(not(windows))]
    let _ = text;
}

fn show(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(LABEL)
        && !window.is_visible().unwrap_or(false)
    {
        let _ = window.show();
        if paths::override_dir().is_none() {
            let _ = window.set_focus();
        }
    }
}

/// Druga próba uruchomienia aplikacji pokazuje okno, które już działa.
pub fn focus(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(LABEL) {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

/// Interfejs woła to po pierwszym narysowaniu.
#[tauri::command]
pub fn window_ready(app: AppHandle) {
    show(&app);
}

/// Pokazuje powód, dla którego aplikacja nie może wystartować. Bez tego
/// po prostu by zniknęła, bo wersja wydaniowa nie ma konsoli.
pub fn fatal(message: &str) {
    eprintln!("{message}");
    #[cfg(windows)]
    {
        use windows_sys::Win32::UI::WindowsAndMessaging::{MB_ICONERROR, MessageBoxW};
        let wide = |text: &str| text.encode_utf16().chain([0]).collect::<Vec<u16>>();
        let (message, title) = (wide(message), wide("Wrapped llama"));
        // SAFETY: oba napisy kończą się zerem i żyją do końca wywołania.
        unsafe { MessageBoxW(std::ptr::null_mut(), message.as_ptr(), title.as_ptr(), MB_ICONERROR) };
    }
}

#[cfg(windows)]
mod title_bar {
    use tauri::WebviewWindow;
    use windows_sys::Win32::Graphics::Dwm::{DWMWA_CAPTION_COLOR, DWMWA_TEXT_COLOR, DwmSetWindowAttribute};

    /// Windows 11 koloruje pasek tytułu; Windows 10 ignoruje te atrybuty.
    pub fn set_colors(window: &WebviewWindow, caption: (u8, u8, u8), text: (u8, u8, u8)) {
        let Ok(hwnd) = window.hwnd() else { return };
        for (attribute, (r, g, b)) in [(DWMWA_CAPTION_COLOR, caption), (DWMWA_TEXT_COLOR, text)] {
            let colorref = u32::from_le_bytes([r, g, b, 0]);
            // SAFETY: uchwyt należy do żywego okna, a wskaźnik do lokalnej zmiennej o podanym rozmiarze.
            unsafe {
                DwmSetWindowAttribute(hwnd.0, attribute as u32, (&raw const colorref).cast(), size_of::<u32>() as u32);
            }
        }
    }
}
