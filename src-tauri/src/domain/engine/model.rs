use serde::{Deserialize, Serialize};

/// Engine builds (ADR-002 decision 12). The dir name is also the resources/engine/<dir>.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum Variant {
    #[serde(rename = "mac-arm64")]
    MacArm64,
    #[serde(rename = "win-cuda")]
    WinCuda,
    #[serde(rename = "win-cpu")]
    WinCpu,
}

impl Variant {
    pub fn dir(self) -> &'static str {
        match self {
            Variant::MacArm64 => "mac-arm64",
            Variant::WinCuda => "win-cuda",
            Variant::WinCpu => "win-cpu",
        }
    }

    pub const ALL: [Variant; 3] = [Variant::MacArm64, Variant::WinCuda, Variant::WinCpu];
}

#[cfg_attr(not(windows), allow(dead_code))]
#[derive(Debug, Clone, PartialEq)]
pub struct Gpu {
    pub name: String,
    /// CUDA compute capability (major, minor).
    pub cc: (u32, u32),
    pub mem_bytes: u64,
}

pub enum Platform {
    Mac {
        major: u32,
    },
    /// `gpus` is `Err` when NVML could not be read.
    #[cfg_attr(not(windows), allow(dead_code))]
    Windows {
        gpus: Result<Vec<Gpu>, ()>,
        driver_major: Option<u32>,
    },
}

/// Why the choice is not the best build, so the screen can say so.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Reason {
    OldMacos,
    OldGpu,
    OldDriver,
    NoGpu,
    ReadFailed,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Choice {
    /// `None`: this machine can't run the engine (macOS 14 or older).
    pub variant: Option<Variant>,
    pub reason: Option<Reason>,
    pub gpu: Option<String>,
}

/// What the installed engine said in its hello, kept in the app DB.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Installed {
    pub variant: Variant,
    pub lock_sha256: String,
    pub device: String,
    pub python: String,
    pub python_full: String,
    pub torch: String,
    pub ultralytics: String,
    pub gpu: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineStatus {
    pub choice: Choice,
    pub installed: Option<Installed>,
    /// The installed lock differs from the one this app ships: training is blocked (S18b).
    pub update_needed: bool,
    pub installing: bool,
    /// Bytes under `engine/` on disk.
    pub disk_bytes: u64,
    /// About how much installing (or updating) the build downloads; from the bundled size.json.
    pub download_bytes: Option<u64>,
}
