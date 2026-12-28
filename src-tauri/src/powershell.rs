use std::process::{Command, Output};

use base64::engine::general_purpose::STANDARD;
use base64::Engine;

use crate::models::CommandResult;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x08000000;

const UTF8_PREAMBLE: &str = concat!(
    "$ErrorActionPreference = 'Stop'; ",
    "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; ",
    "$OutputEncoding = [System.Text.Encoding]::UTF8;\n",
    "$ProgressPreference = 'SilentlyContinue';\n",
    "$InformationPreference = 'SilentlyContinue';\n",
);

pub fn clean_stderr(raw: &str) -> String {
    let mut cleaned = String::with_capacity(raw.len());
    let mut rest = raw;

    while let Some(start) = rest.find("<Objs") {
        cleaned.push_str(&rest[..start]);
        if let Some(end_rel) = rest[start..].find("</Objs>") {
            rest = &rest[start + end_rel + "</Objs>".len()..];
        } else {
            rest = "";
            break;
        }
    }
    cleaned.push_str(rest);

    let lines: Vec<&str> = cleaned
        .lines()
        .map(|line| {
            let trimmed = line.trim();
            if trimmed == "#< CLIXML" {
                ""
            } else if let Some(after) = trimmed.strip_prefix("#< CLIXML") {
                after.trim()
            } else {
                line.trim_end()
            }
        })
        .collect();

    let joined = lines.join("\n");
    joined.trim().to_string()
}

fn encode_utf16le_base64(script: &str) -> String {
    let mut bytes = Vec::with_capacity(script.len() * 2);
    for unit in script.encode_utf16() {
        bytes.extend_from_slice(&unit.to_le_bytes());
    }
    STANDARD.encode(bytes)
}

fn execute_powershell(script: &str) -> Result<Output, String> {
    let full_script = format!("{UTF8_PREAMBLE}{script}");
    let encoded = encode_utf16le_base64(&full_script);

    let mut cmd = Command::new("powershell.exe");
    cmd.args([
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-EncodedCommand",
        &encoded,
    ]);

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    cmd.output().map_err(|err| err.to_string())
}

pub fn run_powershell(script: &str) -> CommandResult {
    match execute_powershell(script) {
        Ok(output) => CommandResult {
            success: output.status.success(),
            stdout: String::from_utf8_lossy(&output.stdout).trim().to_string(),
            stderr: clean_stderr(&String::from_utf8_lossy(&output.stderr)),
            executed_cmd: script.to_string(),
        },
        Err(err) => CommandResult {
            success: false,
            stdout: String::new(),
            stderr: err,
            executed_cmd: script.to_string(),
        },
    }
}

pub fn run_powershell_raw(script: &str) -> Result<String, String> {
    let output = execute_powershell(script)?;
    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if output.status.success() {
        return Ok(stdout);
    }

    let stderr = clean_stderr(&String::from_utf8_lossy(&output.stderr));
    if !stderr.is_empty() {
        Err(stderr)
    } else if !stdout.is_empty() {
        Err(stdout)
    } else {
        Err(format!("PowerShell завершился с кодом: {}", output.status))
    }
}

#[cfg(test)]
mod tests {
    use super::clean_stderr;

    #[test]
    fn clean_stderr_strips_pure_clixml() {
        let sample = "#< CLIXML\r\n<Objs Version=\"1.1.0.1\" xmlns=\"http://schemas.microsoft.com/powershell/2004/04\"><Obj S=\"progress\"><TN RefId=\"0\"><T>System.Management.Automation.PSCustomObject</T></TN><S N=\"PC\">DESKTOP\\User</S></Obj></Objs>\r\n";
        assert_eq!(clean_stderr(sample), "");
    }

    #[test]
    fn clean_stderr_preserves_real_error_with_clixml() {
        let sample = "#< CLIXML\r\n<Objs Version=\"1.1.0.1\"><S>noise</Objs>\r\nОтказано в доступе.\r\n";
        assert_eq!(clean_stderr(sample), "Отказано в доступе.");
    }

    #[test]
    fn clean_stderr_passes_plain_text() {
        assert_eq!(clean_stderr("  Ошибка выполнения  \r\n"), "Ошибка выполнения");
    }
}
