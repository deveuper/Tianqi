#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <string>

static int fail(const std::wstring& message, DWORD error = ERROR_SUCCESS) {
	std::wstring detail = message;
	if (error) {
		wchar_t explanation[1024] = {};
		FormatMessageW(FORMAT_MESSAGE_FROM_SYSTEM | FORMAT_MESSAGE_IGNORE_INSERTS, nullptr, error, 0, explanation, 1024, nullptr);
		detail += L"\n\nWindows 错误 " + std::to_wstring(error) + L"：" + explanation;
	}
	MessageBoxW(nullptr, detail.c_str(), L"Pi DeveAgent", MB_OK | MB_ICONERROR);
	return 1;
}

static bool fileExists(const std::wstring& path) {
	const DWORD attributes = GetFileAttributesW(path.c_str());
	return attributes != INVALID_FILE_ATTRIBUTES && !(attributes & FILE_ATTRIBUTE_DIRECTORY);
}

int WINAPI wWinMain(HINSTANCE, HINSTANCE, PWSTR arguments, int) {
	try {
		wchar_t module[32768] = {};
		const DWORD length = GetModuleFileNameW(nullptr, module, 32768);
		if (!length || length >= 32768) return fail(L"无法确定软件目录，请从完整解压的文件夹启动。", GetLastError());
		const std::wstring executable(module, length);
		const size_t separator = executable.find_last_of(L"\\/");
		if (separator == std::wstring::npos) return fail(L"无法确定软件目录。请重新完整解压软件包。");
		const std::wstring home = executable.substr(0, separator == 2 && executable[1] == L':' ? 3 : separator);
		for (const wchar_t* relative : { L"\\runtime\\active.json", L"\\tools\\node-v22.23.3-win-x64\\node.exe", L"\\shell\\resources\\app.asar", L"\\shell\\Pi DeveAgent.exe" }) {
			if (!fileExists(home + relative)) return fail(L"软件包不完整。请完整解压全部文件，不要只复制入口 EXE。\n\n缺少：" + home + relative);
		}
		const std::wstring desktop = home + L"\\shell\\Pi DeveAgent.exe";
		std::wstring command = L"\"" + desktop + L"\"";
		// WinMain supplies the untouched argument tail; forwarding it preserves Unicode, quoting and empty arguments.
		if (arguments && *arguments) command += L" " + std::wstring(arguments);
		if (command.size() >= 32767) return fail(L"启动参数过长，请减少参数后重试。");
		// This changes only the short-lived entry process and its child, never the user's persistent environment or settings.
		if (!SetEnvironmentVariableW(L"PIAGENT_HOME", home.c_str())) return fail(L"无法设置软件目录。", GetLastError());
		STARTUPINFOW startup = {};
		startup.cb = sizeof(startup);
		PROCESS_INFORMATION process = {};
		if (!CreateProcessW(desktop.c_str(), command.data(), nullptr, nullptr, FALSE, 0, nullptr, home.c_str(), &startup, &process)) return fail(L"无法启动 Pi DeveAgent，请检查软件包是否完整。\n\n" + desktop, GetLastError());
		CloseHandle(process.hThread);
		CloseHandle(process.hProcess);
		return 0;
	} catch (...) {
		return fail(L"启动失败，请完整解压软件包后重试。");
	}
}
