//! Reads CPU, memory and GPU the way Activity Monitor / Task Manager count them (H16).
//! Every value is optional: one that can't be read is `None`, never an error.

use super::Usage;

/// CPU busy and total ticks, all cores together.
pub(super) type Ticks = (u64, u64);

/// % busy between two tick reads; `None` if no time passed (or the counter went back).
pub(super) fn cpu_pct(prev: Ticks, now: Ticks) -> Option<f64> {
    let (busy, total) = (now.0.checked_sub(prev.0)?, now.1.checked_sub(prev.1)?);
    (total > 0).then(|| (busy as f64 * 100.0 / total as f64).min(100.0))
}

/// Keeps what a read needs between reads: the last CPU ticks and the GPU handle.
pub struct Reader {
    prev: Option<Ticks>,
    os: os::State,
}

impl Reader {
    pub fn new() -> Self {
        Self {
            prev: None,
            os: os::State::new(),
        }
    }

    /// Forgets the last CPU ticks, so the next CPU value covers only the time after this.
    pub fn baseline(&mut self) {
        self.prev = os::ticks(&self.os);
    }

    pub fn read(&mut self) -> Usage {
        let now = os::ticks(&self.os);
        let cpu = match (self.prev, now) {
            (Some(p), Some(n)) => cpu_pct(p, n),
            _ => None,
        };
        self.prev = now.or(self.prev);
        let mut u = os::read(&mut self.os);
        u.cpu = cpu;
        fake(&mut u);
        u
    }
}

/// Test device (debug builds only): `VC_FAKE_MEM_USED_PCT=93` makes memory read 93 % used.
fn fake(u: &mut Usage) {
    #[cfg(debug_assertions)]
    if let (Some(pct), Some(total)) = (
        std::env::var("VC_FAKE_MEM_USED_PCT")
            .ok()
            .and_then(|v| v.parse::<f64>().ok()),
        u.mem_total,
    ) {
        u.mem_used = Some((total as f64 * pct / 100.0) as u64);
        u.mem_free_level = Some((100.0 - pct).max(0.0) as u32);
    }
    #[cfg(not(debug_assertions))]
    let _ = u;
}

#[cfg(target_os = "macos")]
#[allow(deprecated)] // libc points at the mach2 crate for the mach calls; we add no crate.
mod os {
    use super::{Ticks, Usage};
    use core_foundation::base::{CFType, TCFType};
    use core_foundation::dictionary::CFDictionary;
    use core_foundation::number::CFNumber;
    use core_foundation::string::CFString;
    use std::ffi::{c_char, c_void};

    pub struct State {
        host: libc::mach_port_t,
    }

    impl State {
        pub fn new() -> Self {
            Self {
                host: unsafe { libc::mach_host_self() },
            }
        }
    }

    pub fn ticks(s: &State) -> Option<Ticks> {
        let mut info = libc::host_cpu_load_info {
            cpu_ticks: [0; libc::CPU_STATE_MAX as usize],
        };
        let mut count = libc::HOST_CPU_LOAD_INFO_COUNT;
        let r = unsafe {
            libc::host_statistics(
                s.host,
                libc::HOST_CPU_LOAD_INFO,
                &mut info as *mut _ as libc::host_info_t,
                &mut count,
            )
        };
        if r != libc::KERN_SUCCESS {
            return None;
        }
        let t = |i: libc::c_int| info.cpu_ticks[i as usize] as u64;
        let busy = t(libc::CPU_STATE_USER) + t(libc::CPU_STATE_SYSTEM) + t(libc::CPU_STATE_NICE);
        Some((busy, busy + t(libc::CPU_STATE_IDLE)))
    }

    fn sysctl<T: Default>(name: &std::ffi::CStr) -> Option<T> {
        let mut v = T::default();
        let mut len = std::mem::size_of::<T>();
        let r = unsafe {
            libc::sysctlbyname(
                name.as_ptr(),
                &mut v as *mut T as *mut c_void,
                &mut len,
                std::ptr::null_mut(),
                0,
            )
        };
        (r == 0 && len == std::mem::size_of::<T>()).then_some(v)
    }

    pub fn read(s: &mut State) -> Usage {
        let total = sysctl::<u64>(c"hw.memsize");
        // Activity Monitor's "Memory Used": app memory + wired + compressed.
        let used = vm(s.host).map(|v| {
            let page = unsafe { libc::vm_page_size } as u64;
            let app = (v.internal_page_count as u64).saturating_sub(v.purgeable_count as u64);
            (app + v.wire_count as u64 + v.compressor_page_count as u64) * page
        });
        let swap = sysctl::<libc::xsw_usage>(c"vm.swapusage").map(|x| x.xsu_used);
        Usage {
            mem_used: used,
            mem_total: total,
            mem_free_level: sysctl::<u32>(c"kern.memorystatus_level"),
            swap_used: swap,
            gpu: gpu_util(),
            // Apple silicon: the GPU uses system memory, already counted above (D2 ⑥).
            unified: cfg!(target_arch = "aarch64"),
            ..Usage::default()
        }
    }

    fn vm(host: libc::mach_port_t) -> Option<libc::vm_statistics64> {
        let mut v: libc::vm_statistics64 = unsafe { std::mem::zeroed() };
        let mut count = libc::HOST_VM_INFO64_COUNT;
        let r = unsafe {
            libc::host_statistics64(
                host,
                libc::HOST_VM_INFO64,
                &mut v as *mut _ as libc::host_info64_t,
                &mut count,
            )
        };
        (r == libc::KERN_SUCCESS).then_some(v)
    }

    type IoObject = libc::mach_port_t;

    #[link(name = "IOKit", kind = "framework")]
    unsafe extern "C" {
        fn IOServiceMatching(name: *const c_char) -> *mut c_void;
        fn IOServiceGetMatchingServices(
            main: libc::mach_port_t,
            matching: *mut c_void,
            existing: *mut IoObject,
        ) -> libc::kern_return_t;
        fn IOIteratorNext(iterator: IoObject) -> IoObject;
        fn IORegistryEntryCreateCFProperty(
            entry: IoObject,
            key: *const c_void,
            allocator: *const c_void,
            options: u32,
        ) -> *const c_void;
        fn IOObjectRelease(object: IoObject) -> libc::kern_return_t;
    }

    /// "Device Utilization %" of the first IOAccelerator (the GPU), no permission needed.
    fn gpu_util() -> Option<f64> {
        let mut iter: IoObject = 0;
        // IOServiceGetMatchingServices takes over the matching dictionary.
        let matching = unsafe { IOServiceMatching(c"IOAccelerator".as_ptr()) };
        if matching.is_null()
            || unsafe { IOServiceGetMatchingServices(0, matching, &mut iter) } != 0
        {
            return None;
        }
        let mut found = None;
        loop {
            let entry = unsafe { IOIteratorNext(iter) };
            if entry == 0 {
                break;
            }
            if found.is_none() {
                found = perf_util(entry);
            }
            unsafe { IOObjectRelease(entry) };
        }
        unsafe { IOObjectRelease(iter) };
        found
    }

    fn perf_util(entry: IoObject) -> Option<f64> {
        let key = CFString::from_static_string("PerformanceStatistics");
        let p = unsafe {
            IORegistryEntryCreateCFProperty(
                entry,
                key.as_concrete_TypeRef() as *const c_void,
                std::ptr::null(),
                0,
            )
        };
        if p.is_null() {
            return None;
        }
        let stats = unsafe { CFType::wrap_under_create_rule(p as _) };
        let dict = stats.downcast::<CFDictionary>()?;
        let dict: CFDictionary<CFString, CFType> =
            unsafe { CFDictionary::wrap_under_get_rule(dict.as_concrete_TypeRef()) };
        dict.find(CFString::from_static_string("Device Utilization %"))?
            .downcast::<CFNumber>()?
            .to_f64()
    }
}

#[cfg(windows)]
mod os {
    //! shortcut: unverified (no Windows machine, not compiled here); check on the first Windows run.
    use super::{Ticks, Usage};
    use windows_sys::Win32::Foundation::FILETIME;
    use windows_sys::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};
    use windows_sys::Win32::System::Threading::GetSystemTimes;

    /// NVML stays loaded between reads; `None` = no NVIDIA driver (CPU and memory only).
    pub struct State {
        nvml: Option<nvml_wrapper::Nvml>,
    }

    impl State {
        pub fn new() -> Self {
            Self {
                nvml: nvml_wrapper::Nvml::init().ok(),
            }
        }
    }

    fn ft(f: FILETIME) -> u64 {
        ((f.dwHighDateTime as u64) << 32) | f.dwLowDateTime as u64
    }

    pub fn ticks(_: &State) -> Option<Ticks> {
        let z = FILETIME {
            dwLowDateTime: 0,
            dwHighDateTime: 0,
        };
        let (mut idle, mut kernel, mut user) = (z, z, z);
        if unsafe { GetSystemTimes(&mut idle, &mut kernel, &mut user) } == 0 {
            return None;
        }
        // Kernel time includes idle time.
        let total = ft(kernel) + ft(user);
        Some((total.saturating_sub(ft(idle)), total))
    }

    pub fn read(s: &mut State) -> Usage {
        let mut m: MEMORYSTATUSEX = unsafe { std::mem::zeroed() };
        m.dwLength = std::mem::size_of::<MEMORYSTATUSEX>() as u32;
        let mem = (unsafe { GlobalMemoryStatusEx(&mut m) } != 0)
            .then(|| (m.ullTotalPhys - m.ullAvailPhys, m.ullTotalPhys));
        let dev = s.nvml.as_ref().and_then(|n| n.device_by_index(0).ok());
        let util = dev.as_ref().and_then(|d| d.utilization_rates().ok());
        let vram = dev.as_ref().and_then(|d| d.memory_info().ok());
        Usage {
            mem_used: mem.map(|m| m.0),
            mem_total: mem.map(|m| m.1),
            gpu: util.map(|u| u.gpu as f64),
            gpu_mem_used: vram.as_ref().map(|v| v.used),
            gpu_mem_total: vram.as_ref().map(|v| v.total),
            ..Usage::default()
        }
    }
}

#[cfg(not(any(target_os = "macos", windows)))]
mod os {
    use super::{Ticks, Usage};
    pub struct State;
    impl State {
        pub fn new() -> Self {
            Self
        }
    }
    pub fn ticks(_: &State) -> Option<Ticks> {
        None
    }
    pub fn read(_: &mut State) -> Usage {
        Usage::default()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cpu_pct_is_busy_over_total_between_reads() {
        assert_eq!(cpu_pct((100, 1000), (150, 1100)), Some(50.0));
        assert_eq!(cpu_pct((100, 1000), (100, 1000)), None);
        assert_eq!(cpu_pct((100, 1000), (90, 1100)), None);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn reads_this_mac() {
        let mut r = Reader::new();
        r.baseline();
        std::thread::sleep(std::time::Duration::from_millis(300));
        let u = r.read();
        let (used, total) = (u.mem_used.unwrap(), u.mem_total.unwrap());
        assert!(used > 0 && used < total, "{used} of {total}");
        assert!((0.0..=100.0).contains(&u.cpu.unwrap()));
        assert!(u.mem_free_level.unwrap() <= 100);
        assert!(u.swap_used.is_some());
        // A Mac without an IOAccelerator entry reads None, never an error.
        if let Some(g) = u.gpu {
            assert!((0.0..=100.0).contains(&g));
        }
    }
}
