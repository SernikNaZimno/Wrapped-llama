// Wersja wydaniowa nie otwiera okna konsoli obok aplikacji.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    wrapped_llama::run();
}
