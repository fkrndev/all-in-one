//! Processes that must never outlive the app, not even when it crashes or is ended by force: Windows ends them itself.

use tokio::process::Child;

#[cfg(windows)]
pub fn tie(child: &Child) {
    use std::sync::OnceLock;
    use windows::Win32::Foundation::HANDLE;
    use windows::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE, JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JobObjectExtendedLimitInformation, SetInformationJobObject,
    };
    /// Never closed here, so Windows closes it together with the app, which ends everything inside.
    static JOB: OnceLock<Option<usize>> = OnceLock::new();
    // SAFETY: plain calls with a handle and a structure of the size that is passed along.
    let job = JOB.get_or_init(|| unsafe {
        let job = CreateJobObjectW(None, None).ok()?;
        let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        SetInformationJobObject(job, JobObjectExtendedLimitInformation, (&raw const limits).cast(), size_of_val(&limits) as u32).ok()?;
        Some(job.0 as usize)
    });
    if let (Some(job), Some(process)) = (job, child.raw_handle()) {
        // SAFETY: both handles are open. Without this, the process is still ended when the app closes normally.
        let _ = unsafe { AssignProcessToJobObject(HANDLE(*job as _), HANDLE(process.cast())) };
    }
}

#[cfg(not(windows))]
pub fn tie(_: &Child) {}
