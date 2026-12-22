//! The little bit of native-side copy (Dock menu, tray menu, etc.).
//!
//! Only menus drawn by the system himself need this table; in-WebView UI copy uses the frontend glossary.
//! The locale comes from `settings.json`'s `locale`, the same value the frontend settings page uses.

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Locale {
    En,
    ZhCn,
    ZhTw,
    Ja,
    Ko,
    Es,
}

impl Locale {
    pub fn from_tag(tag: &str) -> Self {
        match tag {
            "zh-CN" => Locale::ZhCn,
            "zh-TW" => Locale::ZhTw,
            "ja" => Locale::Ja,
            "ko" => Locale::Ko,
            "es" => Locale::Es,
            _ => Locale::En,
        }
    }
}

pub struct Strings {
    /// Dock menu: "Opened" section header
    pub opened: &'static str,
    /// Dock menu: "Recent" section header
    pub recent: &'static str,
    pub new_window: &'static str,
    /// Placeholder item shown when both lists are empty
    pub empty: &'static str,
    pub agent_tasks: &'static str,
    pub running: &'static str,
    pub completed: &'static str,
    pub queued: &'static str,
    pub failed: &'static str,
    pub stopped: &'static str,
    pub task_active: &'static str,
    pub task_success: &'static str,
    pub task_failure: &'static str,
    pub more_tasks: &'static str,
    pub no_agent_tasks: &'static str,
    /// Menu-bar popup: "Open Windows" section header
    pub open_windows: &'static str,
    /// Menu-bar popup: "Frequently Used Files" section header
    pub recent_files: &'static str,
}

pub fn strings(locale: Locale) -> &'static Strings {
    match locale {
        Locale::En => &EN,
        Locale::ZhCn => &ZH_CN,
        Locale::ZhTw => &ZH_TW,
        Locale::Ja => &JA,
        Locale::Ko => &KO,
        Locale::Es => &ES,
    }
}

static EN: Strings = Strings {
    opened: "Open",
    recent: "Recent",
    new_window: "New Window",
    empty: "No recent projects",
    agent_tasks: "Agent Tasks",
    running: "Running",
    completed: "Completed",
    queued: "Queued",
    failed: "Failed",
    stopped: "Stopped",
    task_active: "Agent working",
    task_success: "Agent tasks completed",
    task_failure: "Agent tasks didn't all complete",
    more_tasks: "More tasks",
    no_agent_tasks: "No agent tasks",
    open_windows: "Open Windows",
    recent_files: "Frequently Used",
};

static ZH_CN: Strings = Strings {
    opened: "已打开",
    recent: "最近打开",
    new_window: "新建窗口",
    empty: "最近没有打开过项目",
    agent_tasks: "智能体任务",
    running: "执行中",
    completed: "已完成",
    queued: "等待中",
    failed: "失败",
    stopped: "已停止",
    task_active: "智能体执行中",
    task_success: "智能体任务已完成",
    task_failure: "智能体任务未全部完成",
    more_tasks: "更多任务",
    no_agent_tasks: "没有智能体任务",
    open_windows: "打开的窗口",
    recent_files: "常用文件",
};

static ZH_TW: Strings = Strings {
    opened: "已開啟",
    recent: "最近開啟",
    new_window: "新增視窗",
    empty: "最近沒有開啟過專案",
    agent_tasks: "智慧代理任務",
    running: "執行中",
    completed: "已完成",
    queued: "等待中",
    failed: "失敗",
    stopped: "已停止",
    task_active: "智慧代理執行中",
    task_success: "智慧代理任務已完成",
    task_failure: "智慧代理任務未全部完成",
    more_tasks: "更多任務",
    no_agent_tasks: "沒有智慧代理任務",
    open_windows: "開啟的視窗",
    recent_files: "常用檔案",
};

static JA: Strings = Strings {
    opened: "開いている",
    recent: "最近使った項目",
    new_window: "新しいウィンドウ",
    empty: "最近使ったプロジェクトはありません",
    agent_tasks: "エージェントのタスク",
    running: "実行中",
    completed: "完了",
    queued: "待機中",
    failed: "失敗",
    stopped: "停止",
    task_active: "エージェントが実行中",
    task_success: "エージェントのタスクが完了しました",
    task_failure: "エージェントのタスクの一部が完了しませんでした",
    more_tasks: "その他のタスク",
    no_agent_tasks: "エージェントのタスクはありません",
    open_windows: "開いているウィンドウ",
    recent_files: "よく使うファイル",
};

static KO: Strings = Strings {
    opened: "열린 프로젝트",
    recent: "최근 항목",
    new_window: "새 창",
    empty: "최근에 연 프로젝트가 없습니다",
    agent_tasks: "에이전트 작업",
    running: "실행 중",
    completed: "완료",
    queued: "대기 중",
    failed: "실패",
    stopped: "중지됨",
    task_active: "에이전트 실행 중",
    task_success: "에이전트 작업 완료",
    task_failure: "일부 에이전트 작업이 완료되지 않음",
    more_tasks: "작업 더 보기",
    no_agent_tasks: "에이전트 작업 없음",
    open_windows: "열린 창",
    recent_files: "자주 쓰는 파일",
};

static ES: Strings = Strings {
    opened: "Abiertos",
    recent: "Recientes",
    new_window: "Nueva ventana",
    empty: "No hay proyectos recientes",
    agent_tasks: "Tareas del agente",
    running: "En ejecución",
    completed: "Completada",
    queued: "En cola",
    failed: "Fallida",
    stopped: "Detenida",
    task_active: "El agente está trabajando",
    task_success: "Tareas del agente completadas",
    task_failure: "No se completaron todas las tareas del agente",
    more_tasks: "Más tareas",
    no_agent_tasks: "No hay tareas del agente",
    open_windows: "Ventanas abiertas",
    recent_files: "Archivos frecuentes",
};
