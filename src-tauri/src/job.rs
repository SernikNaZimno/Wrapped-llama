//! Grupa procesów, która kończy się razem z aplikacją, także po jej awarii.

use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle, RawHandle};
use std::{io, ptr};

use windows_sys::Win32::System::JobObjects::{
    AssignProcessToJobObject, CreateJobObjectW, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JobObjectExtendedLimitInformation, SetInformationJobObject,
};

/// Zamknięcie grupy (system robi to także za program, który padł) kończy wszystkie jej procesy.
pub struct Job(OwnedHandle);

impl Job {
    pub fn new() -> io::Result<Self> {
        // SAFETY: puste wskaźniki to grupa bez nazwy i z domyślnymi uprawnieniami.
        let handle = unsafe { CreateJobObjectW(ptr::null(), ptr::null()) };
        if handle.is_null() {
            return Err(io::Error::last_os_error());
        }
        // SAFETY: uchwyt jest świeżo utworzony i nikt inny go nie zamknie.
        let job = Self(unsafe { OwnedHandle::from_raw_handle(handle) });
        let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        // SAFETY: wskaźnik i rozmiar opisują tę samą, żyjącą strukturę właściwego typu.
        check(unsafe {
            SetInformationJobObject(
                handle,
                JobObjectExtendedLimitInformation,
                (&raw const limits).cast(),
                size_of_val(&limits) as u32,
            )
        })?;
        Ok(job)
    }

    /// Od tej chwili także procesy, które `process` dopiero uruchomi, należą do grupy.
    pub fn add(&self, process: RawHandle) -> io::Result<()> {
        // SAFETY: uchwyt grupy żyje tak długo jak `self`, a błędny uchwyt procesu daje zwykły błąd.
        check(unsafe { AssignProcessToJobObject(self.0.as_raw_handle(), process) })
    }
}

fn check(ok: i32) -> io::Result<()> {
    if ok == 0 { Err(io::Error::last_os_error()) } else { Ok(()) }
}
