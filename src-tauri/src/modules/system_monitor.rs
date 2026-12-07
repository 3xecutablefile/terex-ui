use serde::Serialize;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use sysinfo::{
    Components, Disks, Gpu, Gpus, Networks, ProcessRefreshKind, ProcessesToUpdate, System,
    UpdateKind, Users,
};

use crate::modules::process_control::checked_process;

/// GPU handles are expensive to create, so they are kept only while the Task
/// Manager is open and released by `system_monitor_close`.
const GPU_INTERVAL: Duration = Duration::from_secs(3);
const DISK_INTERVAL: Duration = Duration::from_secs(5);
const COMPONENT_INTERVAL: Duration = Duration::from_secs(10);
const PROCESS_INTERVAL: Duration = Duration::from_millis(1_000);
const USERS_INTERVAL: Duration = Duration::from_secs(60);
const MAX_START_ARGS: usize = 64;
const MAX_START_ARG_LEN: usize = 8_192;

pub struct SystemMonitorState(Arc<Mutex<Option<Monitor>>>);

impl Default for SystemMonitorState {
    fn default() -> Self {
        Self(Arc::new(Mutex::new(None)))
    }
}

struct Monitor {
    system: System,
    disks: Disks,
    networks: Networks,
    users: Option<Users>,
    users_sampled: Option<Instant>,
    components: Option<Components>,
    component_info: Vec<ComponentInfo>,
    component_error: Option<String>,
    components_sampled: Option<Instant>,
    gpu_worker: Option<GpuWorker>,
    gpu_info: Vec<GpuInfo>,
    gpu_error: Option<String>,
    gpu_sampled: Option<Instant>,
    disk_info: Vec<DiskInfo>,
    disks_sampled: Option<Instant>,
    net_info: Vec<NetworkInfo>,
    net_sampled: Option<Instant>,
    process_info: Vec<ProcessInfo>,
    processes_sampled: Option<Instant>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    cpu: CpuSummary,
    memory: MemorySummary,
    gpus: Vec<GpuInfo>,
    disks: Vec<DiskInfo>,
    networks: Vec<NetworkInfo>,
    components: Vec<ComponentInfo>,
    system: SystemInfo,
    capabilities: Capabilities,
    sampled_at: u64,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct CpuSummary {
    brand: Option<String>,
    physical_cores: Option<usize>,
    logical_cores: usize,
    global_usage: f32,
    usage: Vec<f32>,
    frequency_mhz: Option<u64>,
    temperature_c: Option<f32>,
    temperature_label: Option<String>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct MemorySummary {
    total: u64,
    used: u64,
    available: u64,
    swap_total: u64,
    swap_used: u64,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct GpuInfo {
    name: Option<String>,
    vendor: Option<String>,
    model: Option<String>,
    pci: Option<String>,
    usage: Option<f32>,
    used_memory: Option<u64>,
    total_memory: Option<u64>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct DiskInfo {
    name: String,
    mount: String,
    file_system: Option<String>,
    kind: String,
    total: u64,
    available: u64,
    removable: bool,
    read_bytes: u64,
    written_bytes: u64,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct NetworkInfo {
    name: String,
    received_total: u64,
    transmitted_total: u64,
    receive_bps: Option<u64>,
    transmit_bps: Option<u64>,
    link_speed_bps: Option<u64>,
    mac: Option<String>,
    state: Option<String>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct ComponentInfo {
    label: String,
    temperature: Option<f32>,
    max: Option<f32>,
    critical: Option<f32>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct SystemInfo {
    hostname: Option<String>,
    os: Option<String>,
    os_version: Option<String>,
    kernel: Option<String>,
    architecture: String,
    uptime: u64,
    load_average: Option<[f64; 3]>,
}

/// Every flag says the OS supplied the metric on this sample. A `false` flag is
/// always paired with a human-readable reason so the UI can show Unavailable
/// instead of a fabricated zero.
#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Capabilities {
    gpu: bool,
    gpu_usage: bool,
    gpu_memory: bool,
    gpu_reason: Option<String>,
    thermal: bool,
    thermal_reason: Option<String>,
    load_average: bool,
    load_average_reason: Option<String>,
    disk_io: bool,
    network_speed: bool,
    process_owner: bool,
    efficiency_mode: bool,
    efficiency_reason: Option<String>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ProcessInfo {
    pid: u32,
    parent: Option<u32>,
    name: String,
    exe: Option<String>,
    cpu: f32,
    memory: u64,
    virtual_memory: u64,
    /// Summed usage of every GPU, so it can exceed 100% like process CPU. The
    /// OS only reports this on Windows; elsewhere it stays `None`.
    gpu: Option<f32>,
    status: String,
    user: Option<String>,
    started: u64,
    run_time: u64,
}

impl Monitor {
    fn new() -> Result<Self, String> {
        Ok(Self {
            system: System::new().map_err(|error| error.to_string())?,
            disks: Disks::new().map_err(|error| error.to_string())?,
            networks: Networks::new().map_err(|error| error.to_string())?,
            users: None,
            users_sampled: None,
            components: None,
            component_info: Vec::new(),
            component_error: None,
            components_sampled: None,
            gpu_worker: None,
            gpu_info: Vec::new(),
            gpu_error: None,
            gpu_sampled: None,
            disk_info: Vec::new(),
            disks_sampled: None,
            net_info: Vec::new(),
            net_sampled: None,
            process_info: Vec::new(),
            processes_sampled: None,
        })
    }

    fn summary(&mut self) -> Summary {
        self.system.refresh_cpu_usage();
        self.system.refresh_memory();
        self.system.refresh_cpu_frequency();
        self.refresh_networks();
        self.refresh_disks();
        self.refresh_components();
        self.refresh_gpus();

        let cpus = self.system.cpus();
        let (temperature_c, temperature_label) = cpu_temperature(&self.component_info);
        let frequency_mhz = cpus
            .iter()
            .map(|cpu| cpu.frequency())
            .max()
            .filter(|value| *value > 0);
        let load_average = System::load_average()
            .ok()
            .map(|load| [load.one, load.five, load.fifteen]);

        Summary {
            cpu: CpuSummary {
                brand: cpus
                    .first()
                    .map(|cpu| cpu.brand().trim().to_owned())
                    .filter(|brand| !brand.is_empty()),
                physical_cores: System::physical_core_count().ok(),
                logical_cores: cpus.len(),
                global_usage: finite_percentage(self.system.global_cpu_usage()),
                usage: cpus
                    .iter()
                    .map(|cpu| finite_percentage(cpu.usage()))
                    .collect(),
                frequency_mhz,
                temperature_c,
                temperature_label,
            },
            memory: MemorySummary {
                total: self.system.total_memory(),
                used: self.system.used_memory(),
                available: self.system.available_memory(),
                swap_total: self.system.total_swap(),
                swap_used: self.system.used_swap(),
            },
            gpus: self.gpu_info.clone(),
            disks: self.disk_info.clone(),
            networks: self.net_info.clone(),
            components: self.component_info.clone(),
            system: SystemInfo {
                hostname: System::host_name().ok(),
                os: System::name().ok(),
                os_version: System::os_version().ok(),
                kernel: System::kernel_version().ok(),
                architecture: std::env::consts::ARCH.to_owned(),
                uptime: System::uptime().unwrap_or(0),
                load_average,
            },
            capabilities: self.capabilities(),
            sampled_at: now_ms(),
        }
    }

    fn processes(&mut self) -> Vec<ProcessInfo> {
        if self
            .processes_sampled
            .is_some_and(|last| last.elapsed() < PROCESS_INTERVAL)
        {
            return self.process_info.clone();
        }
        self.refresh_users();
        self.system.refresh_processes_specifics(
            ProcessesToUpdate::All,
            true,
            ProcessRefreshKind::nothing()
                .with_cpu()
                .with_memory()
                .with_gpu_usage()
                .with_user(UpdateKind::OnlyIfNotSet)
                .with_exe(UpdateKind::OnlyIfNotSet),
        );
        let collected = {
            let users = self.users.as_ref();
            let mut processes: Vec<ProcessInfo> = self
                .system
                .processes()
                .iter()
                .map(|(pid, process)| ProcessInfo {
                    pid: pid.as_u32(),
                    parent: process.parent().map(|pid| pid.as_u32()),
                    name: process.name().to_string_lossy().into_owned(),
                    exe: process
                        .exe()
                        .map(|path| path.to_string_lossy().into_owned()),
                    cpu: finite_load(process.cpu_usage()),
                    memory: process.memory(),
                    virtual_memory: process.virtual_memory(),
                    gpu: process.gpu_usage().map(finite_load),
                    status: status_label(process.status()),
                    user: process.user_id().and_then(|id| {
                        users
                            .and_then(|list| list.get_user_by_id(id))
                            .map(|user| user.name().to_owned())
                    }),
                    started: process.start_time(),
                    run_time: process.run_time(),
                })
                .collect();
            processes.sort_unstable_by(|a, b| {
                b.cpu
                    .total_cmp(&a.cpu)
                    .then_with(|| b.memory.cmp(&a.memory))
                    .then_with(|| a.pid.cmp(&b.pid))
            });
            processes
        };
        self.process_info = collected;
        self.processes_sampled = Some(Instant::now());
        self.process_info.clone()
    }

    /// Drops the expensive handles so closing the Task Manager returns the
    /// memory GPU and process sampling borrowed.
    fn release(&mut self) {
        // Dropping the worker channels ends the sampler thread, which drops the
        // GPU handle it owns.
        self.gpu_worker = None;
        self.gpu_info.clear();
        self.gpu_error = None;
        self.gpu_sampled = None;
        self.process_info.clear();
        self.processes_sampled = None;
        self.components = None;
        self.component_info.clear();
        self.component_error = None;
        self.components_sampled = None;
        self.disk_info.clear();
        self.disks_sampled = None;
        self.net_info.clear();
        self.net_sampled = None;
    }

    fn refresh_users(&mut self) {
        let stale = self
            .users_sampled
            .is_none_or(|last| last.elapsed() >= USERS_INTERVAL);
        if !stale {
            return;
        }
        match self.users.as_mut() {
            Some(users) => users.refresh(),
            None => {
                if let Ok(users) = Users::new_with_refreshed_list() {
                    self.users = Some(users);
                }
            }
        }
        self.users_sampled = Some(Instant::now());
    }

    fn refresh_networks(&mut self) {
        let elapsed = self
            .net_sampled
            .map(|last| last.elapsed().as_secs_f64())
            .unwrap_or(0.0);
        self.networks.refresh(true);
        let mut info = Vec::new();
        for (name, data) in &self.networks {
            info.push(NetworkInfo {
                name: name.to_string_lossy().into_owned(),
                received_total: data.total_received(),
                transmitted_total: data.total_transmitted(),
                receive_bps: rate(data.received(), elapsed),
                transmit_bps: rate(data.transmitted(), elapsed),
                link_speed_bps: data.transmit_link_speed(),
                mac: Some(data.mac_address().to_string()).filter(|mac| mac != "00:00:00:00:00:00"),
                state: Some(format!("{:?}", data.operational_state())),
            });
        }
        self.net_info = info;
        self.net_info.sort_unstable_by(|a, b| {
            (b.receive_bps.unwrap_or(0) + b.transmit_bps.unwrap_or(0))
                .cmp(&(a.receive_bps.unwrap_or(0) + a.transmit_bps.unwrap_or(0)))
                .then_with(|| a.name.cmp(&b.name))
        });
        self.net_sampled = Some(Instant::now());
    }

    fn refresh_disks(&mut self) {
        if self
            .disks_sampled
            .is_some_and(|last| last.elapsed() < DISK_INTERVAL)
        {
            return;
        }
        self.disks.refresh(true);
        let mut info = Vec::new();
        for disk in &self.disks {
            if disk.total_space() == 0 {
                continue;
            }
            let usage = disk.usage();
            info.push(DiskInfo {
                name: disk.name().to_string_lossy().into_owned(),
                mount: disk.mount_point().to_string_lossy().into_owned(),
                file_system: Some(disk.file_system().to_string_lossy().into_owned())
                    .filter(|value| !value.is_empty()),
                kind: format!("{:?}", disk.kind()),
                total: disk.total_space(),
                available: disk.available_space(),
                removable: disk.is_removable(),
                read_bytes: usage.total_read_bytes,
                written_bytes: usage.total_written_bytes,
            });
        }
        self.disk_info = info;
        self.disk_info
            .sort_unstable_by_key(|disk| std::cmp::Reverse(disk.total));
        self.disks_sampled = Some(Instant::now());
    }

    fn refresh_components(&mut self) {
        if self
            .components_sampled
            .is_some_and(|last| last.elapsed() < COMPONENT_INTERVAL)
        {
            return;
        }
        if self.components.is_none() {
            match Components::new_with_refreshed_list() {
                Ok(components) => self.components = Some(components),
                Err(error) => self.component_error = Some(error.to_string()),
            }
        }
        if let Some(components) = self.components.as_mut() {
            components.refresh(true);
            let mut info: Vec<ComponentInfo> = Vec::new();
            for component in &*components {
                info.push(ComponentInfo {
                    label: component.label().to_owned(),
                    temperature: finite_temperature(component.temperature()),
                    max: finite_temperature(component.max()),
                    critical: finite_temperature(component.critical()),
                });
            }
            info.sort_unstable_by(|a, b| a.label.cmp(&b.label));
            self.component_info = info;
            if self.component_info.is_empty() && self.component_error.is_none() {
                self.component_error =
                    Some("The operating system reported no temperature sensors.".to_owned());
            }
        }
        self.components_sampled = Some(Instant::now());
    }

    fn refresh_gpus(&mut self) {
        if self.gpu_worker.is_none() {
            match spawn_gpu_worker() {
                Ok(worker) => {
                    self.gpu_worker = Some(worker);
                    self.gpu_error = Some("Reading GPU telemetry...".to_owned());
                    self.gpu_sampled = None;
                }
                Err(error) => {
                    self.gpu_error = Some(error);
                    return;
                }
            }
        }
        let Some(worker) = self.gpu_worker.as_mut() else {
            return;
        };
        let mut received = false;
        while let Ok(sample) = worker.results.try_recv() {
            received = true;
            self.gpu_info = sample.gpus;
            self.gpu_error = sample.error;
        }
        if received && self.gpu_info.is_empty() && self.gpu_error.is_none() {
            self.gpu_error = Some("No GPU was reported by the operating system.".to_owned());
        }
        let due = self
            .gpu_sampled
            .is_none_or(|last| last.elapsed() >= GPU_INTERVAL);
        if !due {
            return;
        }
        let sent = self
            .gpu_worker
            .as_ref()
            .is_some_and(|worker| worker.requests.send(()).is_ok());
        if sent {
            self.gpu_sampled = Some(Instant::now());
        } else {
            self.gpu_worker = None;
            self.gpu_error = Some("GPU monitoring stopped unexpectedly.".to_owned());
        }
    }

    fn capabilities(&self) -> Capabilities {
        let gpu = !self.gpu_info.is_empty();
        let thermal = !self.component_info.is_empty();
        let load = System::load_average();
        let load_average = load.is_ok();
        let efficiency_mode = cfg!(windows) || cfg!(unix);
        Capabilities {
            gpu,
            gpu_usage: self.gpu_info.iter().any(|gpu| gpu.usage.is_some()),
            gpu_memory: self.gpu_info.iter().any(|gpu| gpu.total_memory.is_some()),
            gpu_reason: if gpu {
                None
            } else {
                Some(
                    self.gpu_error.clone().unwrap_or_else(|| {
                        "No GPU was reported by the operating system.".to_owned()
                    }),
                )
            },
            thermal,
            thermal_reason: if thermal {
                None
            } else {
                Some(self.component_error.clone().unwrap_or_else(|| {
                    "The operating system reported no temperature sensors.".to_owned()
                }))
            },
            load_average,
            load_average_reason: if load_average {
                None
            } else {
                Some(
                    load.err()
                        .map(|error| error.to_string())
                        .unwrap_or_else(|| {
                            "Load average is not available on this platform.".to_owned()
                        }),
                )
            },
            disk_io: !self.disk_info.is_empty(),
            network_speed: self.net_info.iter().any(|net| net.link_speed_bps.is_some()),
            process_owner: self.users.is_some(),
            efficiency_mode,
            efficiency_reason: if efficiency_mode {
                None
            } else {
                Some("Efficiency mode is not implemented on this platform.".to_owned())
            },
        }
    }
}

/// `Gpus` is `!Send` and Windows usage is time-diff based, so it lives on its
/// own thread for the lifetime of an open Task Manager. Only plain data crosses
/// back through the channel.
struct GpuWorker {
    requests: mpsc::Sender<()>,
    results: mpsc::Receiver<GpuSample>,
}

struct GpuSample {
    gpus: Vec<GpuInfo>,
    error: Option<String>,
}

fn spawn_gpu_worker() -> Result<GpuWorker, String> {
    let (requests, request_rx) = mpsc::channel::<()>();
    let (result_tx, results) = mpsc::channel::<GpuSample>();
    thread::Builder::new()
        .name("tarex-gpu-monitor".to_owned())
        .spawn(move || {
            let mut gpus = match Gpus::new() {
                Ok(gpus) => Some(gpus),
                Err(error) => {
                    let _ = result_tx.send(GpuSample {
                        gpus: Vec::new(),
                        error: Some(format!(
                            "GPU telemetry is unavailable on this system: {error}"
                        )),
                    });
                    None
                }
            };
            while request_rx.recv().is_ok() {
                let sample = match gpus.as_mut() {
                    Some(list) => {
                        list.refresh(true);
                        let info: Vec<GpuInfo> = list.iter().map(read_gpu).collect();
                        let error = info
                            .is_empty()
                            .then(|| "No GPU was reported by the operating system.".to_owned());
                        GpuSample { gpus: info, error }
                    }
                    None => GpuSample {
                        gpus: Vec::new(),
                        error: Some("GPU telemetry is unavailable on this system.".to_owned()),
                    },
                };
                if result_tx.send(sample).is_err() {
                    break;
                }
            }
        })
        .map_err(|error| format!("Could not start GPU monitoring: {error}"))?;
    Ok(GpuWorker { requests, results })
}

fn read_gpu(gpu: &Gpu) -> GpuInfo {
    GpuInfo {
        name: match (gpu.vendor(), gpu.model()) {
            (Some(vendor), Some(model)) => Some(format!("{vendor} {model}")),
            (None, Some(model)) => Some(model.to_owned()),
            (Some(vendor), None) => Some(vendor.to_owned()),
            (None, None) => None,
        },
        vendor: gpu.vendor().map(str::to_owned),
        model: gpu.model().map(str::to_owned),
        pci: Some(gpu.pci().to_string()).filter(|value| !value.is_empty()),
        usage: gpu.usage().map(finite_percentage),
        used_memory: gpu.used_memory(),
        total_memory: gpu.total_memory(),
    }
}

fn finite_percentage(value: f32) -> f32 {
    if value.is_finite() {
        value.clamp(0.0, 100.0)
    } else {
        0.0
    }
}

/// Process CPU usage is relative to one core and may legitimately exceed 100%
/// on a multicore machine, so it is never clamped.
fn finite_load(value: f32) -> f32 {
    if value.is_finite() {
        value.max(0.0)
    } else {
        0.0
    }
}

fn finite_temperature(value: Option<f32>) -> Option<f32> {
    value.filter(|value| value.is_finite())
}

/// `received()` counts bytes since the previous refresh, so the rate is real
/// only when a previous sample and enough elapsed time exist.
fn rate(bytes: u64, elapsed_seconds: f64) -> Option<u64> {
    if elapsed_seconds < 0.25 {
        return None;
    }
    Some((bytes as f64 / elapsed_seconds).round() as u64)
}

fn cpu_temperature(components: &[ComponentInfo]) -> (Option<f32>, Option<String>) {
    const HINTS: &[&str] = &[
        "cpu", "package", "tctl", "tdie", "core", "k10temp", "coretemp", "soc",
    ];
    components
        .iter()
        .filter(|component| {
            let label = component.label.to_ascii_lowercase();
            HINTS.iter().any(|hint| label.contains(hint))
        })
        .filter_map(|component| {
            component
                .temperature
                .map(|temperature| (temperature, component.label.clone()))
        })
        .max_by(|a, b| a.0.total_cmp(&b.0))
        .map(|(temperature, label)| (Some(temperature), Some(label)))
        .unwrap_or((None, None))
}

fn status_label(status: sysinfo::ProcessStatus) -> String {
    use sysinfo::ProcessStatus::*;
    let label = match status {
        Idle => "Idle",
        Run => "Running",
        Sleep => "Sleeping",
        Stop => "Stopped",
        Zombie => "Zombie",
        Tracing => "Tracing",
        Dead => "Dead",
        Wakekill => "Wakekill",
        Waking => "Waking",
        Parked => "Parked",
        LockBlocked => "Locked",
        UninterruptibleDiskSleep => "Disk sleep",
        Suspended => "Suspended",
        _ => "Unknown",
    };
    label.to_owned()
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_millis() as u64)
        .unwrap_or(0)
}

#[tauri::command]
pub async fn system_monitor_summary(
    state: tauri::State<'_, SystemMonitorState>,
) -> Result<Summary, String> {
    let monitor = state.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut guard = monitor.lock().map_err(|error| error.to_string())?;
        if guard.is_none() {
            *guard = Some(Monitor::new()?);
        }
        let monitor = guard.as_mut().ok_or("System monitor is unavailable")?;
        Ok(monitor.summary())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn system_monitor_processes(
    state: tauri::State<'_, SystemMonitorState>,
) -> Result<Vec<ProcessInfo>, String> {
    let monitor = state.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut guard = monitor.lock().map_err(|error| error.to_string())?;
        if guard.is_none() {
            *guard = Some(Monitor::new()?);
        }
        let monitor = guard.as_mut().ok_or("System monitor is unavailable")?;
        Ok(monitor.processes())
    })
    .await
    .map_err(|error| error.to_string())?
}

/// Releases GPU/process handles when the Task Manager closes. The next open
/// re-creates them, so idle RAM is not held by a closed panel.
#[tauri::command]
pub fn system_monitor_close(state: tauri::State<'_, SystemMonitorState>) -> Result<(), String> {
    let mut guard = state.0.lock().map_err(|error| error.to_string())?;
    if let Some(monitor) = guard.as_mut() {
        monitor.release();
    }
    Ok(())
}

#[tauri::command]
pub fn system_monitor_efficiency(pid: u32, started: u64, enabled: bool) -> Result<(), String> {
    checked_process(pid, started)?;
    set_process_priority(pid, enabled)
}

#[tauri::command]
pub fn system_monitor_start_process(
    program: String,
    args: Vec<String>,
    cwd: Option<String>,
) -> Result<u32, String> {
    let program = validate_program(&program)?;
    validate_args(&args)?;
    let working_directory = match cwd {
        Some(directory) if !directory.trim().is_empty() => {
            let path = PathBuf::from(directory.trim());
            if !path.is_dir() {
                return Err("The working directory does not exist or is not a folder.".to_owned());
            }
            Some(path)
        }
        _ => None,
    };
    let mut command = Command::new(&program);
    command
        .args(&args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    if let Some(directory) = working_directory {
        command.current_dir(directory);
    }
    let child = command
        .spawn()
        .map_err(|error| format!("Could not start {program}: {error}"))?;
    Ok(child.id())
}

fn validate_program(program: &str) -> Result<String, String> {
    let program = program.trim();
    if program.is_empty() {
        return Err("Enter a program or executable path.".to_owned());
    }
    if program.len() > 4_096 {
        return Err("The program path is too long.".to_owned());
    }
    if program.contains('\0') || program.contains(&['\n', '\r'][..]) {
        return Err("The program path contains control characters.".to_owned());
    }
    Ok(program.to_owned())
}

fn validate_args(args: &[String]) -> Result<(), String> {
    if args.len() > MAX_START_ARGS {
        return Err(format!("At most {MAX_START_ARGS} arguments are supported."));
    }
    for arg in args {
        if arg.len() > MAX_START_ARG_LEN {
            return Err("An argument is too long.".to_owned());
        }
        if arg.contains('\0') {
            return Err("An argument contains a null character.".to_owned());
        }
    }
    Ok(())
}

#[cfg(windows)]
fn set_process_priority(pid: u32, enabled: bool) -> Result<(), String> {
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::Threading::{
        OpenProcess, SetPriorityClass, IDLE_PRIORITY_CLASS, NORMAL_PRIORITY_CLASS,
        PROCESS_SET_INFORMATION,
    };
    let handle = unsafe { OpenProcess(PROCESS_SET_INFORMATION, 0, pid) };
    if handle.is_null() {
        return Err(format!(
            "The OS denied access to PID {pid}: {}",
            std::io::Error::last_os_error()
        ));
    }
    let class = if enabled {
        IDLE_PRIORITY_CLASS
    } else {
        NORMAL_PRIORITY_CLASS
    };
    let changed = unsafe { SetPriorityClass(handle, class) } != 0;
    let error = std::io::Error::last_os_error();
    unsafe { CloseHandle(handle) };
    if changed {
        Ok(())
    } else {
        Err(format!(
            "The OS refused the priority change for PID {pid}: {error}"
        ))
    }
}

#[cfg(unix)]
fn set_process_priority(pid: u32, enabled: bool) -> Result<(), String> {
    // Nice 19 is the lowest priority the OS offers. Restoring asks for 0;
    // unprivileged callers may be refused and that refusal is reported.
    let nice = if enabled { 19 } else { 0 };
    if unsafe { libc::setpriority(libc::PRIO_PROCESS, pid as libc::id_t, nice) } == 0 {
        return Ok(());
    }
    let error = std::io::Error::last_os_error();
    if error.raw_os_error() == Some(libc::EPERM) {
        return Err(format!(
            "The OS denied the priority change for PID {pid} (permission denied)."
        ));
    }
    Err(format!(
        "The OS refused the priority change for PID {pid}: {error}"
    ))
}

#[cfg(not(any(unix, windows)))]
fn set_process_priority(_pid: u32, _enabled: bool) -> Result<(), String> {
    Err("Efficiency mode is not implemented on this platform.".to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn live_summary_never_invents_values() {
        let mut monitor = Monitor::new().unwrap();
        let summary = monitor.summary();
        assert!(summary.memory.used <= summary.memory.total);
        assert!(summary.cpu.global_usage.is_finite());
        assert!(summary
            .cpu
            .usage
            .iter()
            .all(|value| value.is_finite() && (0.0..=100.0).contains(value)));
        assert_eq!(summary.cpu.usage.len(), summary.cpu.logical_cores);
        assert!(summary.disks.iter().all(|disk| disk.total > 0));
        assert!(summary
            .gpus
            .iter()
            .all(|gpu| gpu.usage.is_none_or(|value| (0.0..=100.0).contains(&value))));
        if summary.gpus.is_empty() {
            assert!(summary.capabilities.gpu_reason.is_some());
        }
        if !summary.capabilities.thermal {
            assert!(summary.capabilities.thermal_reason.is_some());
        }
    }

    #[test]
    fn process_list_has_stable_identity_fields() {
        let mut monitor = Monitor::new().unwrap();
        let processes = monitor.processes();
        assert!(!processes.is_empty());
        // Windows reports the System Idle Process as PID 0, so a positive pid is
        // required of the list as a whole, not of every entry.
        assert!(processes.iter().any(|process| process.pid > 0));
        assert!(processes.iter().all(|process| !process.name.is_empty()));
        assert!(processes
            .iter()
            .all(|process| process.cpu.is_finite() && process.cpu >= 0.0));
        assert!(processes.windows(2).all(|pair| pair[0].cpu >= pair[1].cpu));
    }

    #[test]
    fn start_validation_rejects_empty_and_control_input() {
        assert!(validate_program("   ").is_err());
        assert!(validate_program("cmd\0.exe").is_err());
        assert!(validate_program("cmd\n.exe").is_err());
        assert_eq!(validate_program(" notepad ").unwrap(), "notepad");
        assert!(validate_args(&["ok".to_owned()]).is_ok());
        assert!(validate_args(&["bad\0arg".to_owned()]).is_err());
        let too_many = vec!["x".to_owned(); MAX_START_ARGS + 1];
        assert!(validate_args(&too_many).is_err());
    }

    #[test]
    fn release_drops_gpu_and_process_handles() {
        let mut monitor = Monitor::new().unwrap();
        let _ = monitor.summary();
        let _ = monitor.processes();
        monitor.release();
        assert!(monitor.gpu_worker.is_none());
        assert!(monitor.gpu_info.is_empty());
        assert!(monitor.process_info.is_empty());
        assert!(monitor.processes_sampled.is_none());
    }
}
