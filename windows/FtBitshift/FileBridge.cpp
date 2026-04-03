#include "pch.h"
#include "FileBridge.h"

#include <shobjidl.h>
#include <wincrypt.h>

#include <fstream>
#include <string>
#include <vector>

namespace FtBitshift {
namespace {
winrt::Microsoft::ReactNative::ReactContext g_dropContext{nullptr};

std::wstring ToWide(std::string const &value) {
  return std::wstring(winrt::to_hstring(value));
}

std::string ToUtf8(std::wstring const &value) {
  return winrt::to_string(winrt::hstring{value});
}

std::string ReadUtf8FileContents(std::wstring const &path) {
  std::ifstream stream(path, std::ios::binary);
  if (!stream) {
    throw std::runtime_error("Unable to open file.");
  }

  return std::string{std::istreambuf_iterator<char>(stream), std::istreambuf_iterator<char>()};
}

std::wstring ShowOpenFileDialog() {
  winrt::com_ptr<IFileOpenDialog> dialog;
  winrt::check_hresult(CoCreateInstance(CLSID_FileOpenDialog, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(dialog.put())));

  COMDLG_FILTERSPEC filters[] = {
      {L"FactoryTalk Alarm Export (*.xml)", L"*.xml"},
      {L"All Files (*.*)", L"*.*"},
  };

  DWORD options = 0;
  winrt::check_hresult(dialog->GetOptions(&options));
  winrt::check_hresult(dialog->SetOptions(options | FOS_FORCEFILESYSTEM | FOS_FILEMUSTEXIST | FOS_PATHMUSTEXIST));
  winrt::check_hresult(dialog->SetFileTypes(ARRAYSIZE(filters), filters));
  winrt::check_hresult(dialog->SetDefaultExtension(L"xml"));
  winrt::check_hresult(dialog->SetTitle(L"Select FactoryTalk XML Export"));

  const HRESULT showResult = dialog->Show(nullptr);
  if (showResult == HRESULT_FROM_WIN32(ERROR_CANCELLED)) {
    return L"";
  }

  winrt::check_hresult(showResult);

  winrt::com_ptr<IShellItem> item;
  winrt::check_hresult(dialog->GetResult(item.put()));

  PWSTR filePath = nullptr;
  winrt::check_hresult(item->GetDisplayName(SIGDN_FILESYSPATH, &filePath));
  std::wstring path{filePath};
  CoTaskMemFree(filePath);
  return path;
}

std::wstring ShowSaveFileDialog(std::wstring const &suggestedName) {
  winrt::com_ptr<IFileSaveDialog> dialog;
  winrt::check_hresult(CoCreateInstance(CLSID_FileSaveDialog, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(dialog.put())));

  COMDLG_FILTERSPEC filters[] = {
      {L"Excel Workbook (*.xlsx)", L"*.xlsx"},
  };

  DWORD options = 0;
  winrt::check_hresult(dialog->GetOptions(&options));
  winrt::check_hresult(dialog->SetOptions(options | FOS_FORCEFILESYSTEM | FOS_OVERWRITEPROMPT | FOS_PATHMUSTEXIST));
  winrt::check_hresult(dialog->SetFileTypes(ARRAYSIZE(filters), filters));
  winrt::check_hresult(dialog->SetDefaultExtension(L"xlsx"));
  winrt::check_hresult(dialog->SetTitle(L"Choose Excel Export Path"));
  if (!suggestedName.empty()) {
    winrt::check_hresult(dialog->SetFileName(suggestedName.c_str()));
  }

  const HRESULT showResult = dialog->Show(nullptr);
  if (showResult == HRESULT_FROM_WIN32(ERROR_CANCELLED)) {
    return L"";
  }

  winrt::check_hresult(showResult);

  winrt::com_ptr<IShellItem> item;
  winrt::check_hresult(dialog->GetResult(item.put()));

  PWSTR filePath = nullptr;
  winrt::check_hresult(item->GetDisplayName(SIGDN_FILESYSPATH, &filePath));
  std::wstring path{filePath};
  CoTaskMemFree(filePath);
  return path;
}

std::vector<std::byte> DecodeBase64(std::string const &base64) {
  DWORD bytesNeeded = 0;
  if (!CryptStringToBinaryA(
          base64.c_str(),
          static_cast<DWORD>(base64.size()),
          CRYPT_STRING_BASE64,
          nullptr,
          &bytesNeeded,
          nullptr,
          nullptr)) {
    throw std::runtime_error("Unable to decode workbook content.");
  }

  std::vector<std::byte> bytes(bytesNeeded);
  if (!CryptStringToBinaryA(
          base64.c_str(),
          static_cast<DWORD>(base64.size()),
          CRYPT_STRING_BASE64,
          reinterpret_cast<BYTE *>(bytes.data()),
          &bytesNeeded,
          nullptr,
          nullptr)) {
    throw std::runtime_error("Unable to decode workbook content.");
  }

  return bytes;
}

void WriteBytes(std::wstring const &path, std::vector<std::byte> const &bytes) {
  std::ofstream stream(path, std::ios::binary | std::ios::trunc);
  if (!stream) {
    throw std::runtime_error("Unable to create destination file.");
  }

  stream.write(reinterpret_cast<char const *>(bytes.data()), static_cast<std::streamsize>(bytes.size()));
  if (!stream.good()) {
    throw std::runtime_error("Unable to write destination file.");
  }
}

template <typename TPromise>
void RejectWithUtf8(TPromise const &result, std::string const &message) noexcept {
  result.Reject(message.c_str());
}

template <typename TPromise>
void RejectWithUtf8(TPromise const &result, winrt::hresult_error const &error) noexcept {
  const auto message = ToUtf8(std::wstring{error.message()});
  result.Reject(message.c_str());
}

} // namespace

void FileBridge::Initialize(winrt::Microsoft::ReactNative::ReactContext const &reactContext) noexcept {
  m_context = reactContext;
  g_dropContext = reactContext;
}

void FileBridge::pickXmlFile(
    winrt::Microsoft::ReactNative::ReactPromise<winrt::Microsoft::ReactNative::JSValueObject> result) noexcept {
  m_context.UIDispatcher().Post([result]() noexcept {
    try {
      const auto path = ShowOpenFileDialog();
      if (path.empty()) {
        winrt::Microsoft::ReactNative::JSValueObject response;
        response["content"] = "";
        response["path"] = "";
        result.Resolve(response);
        return;
      }

      winrt::Microsoft::ReactNative::JSValueObject response;
      response["content"] = ReadUtf8FileContents(path);
      response["path"] = ToUtf8(path);
      result.Resolve(response);
    } catch (winrt::hresult_error const &error) {
      RejectWithUtf8(result, error);
    } catch (std::exception const &error) {
      RejectWithUtf8(result, std::string{error.what()});
    }
  });
}

void FileBridge::pickSaveFile(
    std::string suggestedFileName,
    winrt::Microsoft::ReactNative::ReactPromise<std::string> result) noexcept {
  m_context.UIDispatcher().Post([result, suggestedName = ToWide(suggestedFileName)]() noexcept {
    try {
      result.Resolve(ToUtf8(ShowSaveFileDialog(suggestedName)));
    } catch (winrt::hresult_error const &error) {
      RejectWithUtf8(result, error);
    } catch (std::exception const &error) {
      RejectWithUtf8(result, std::string{error.what()});
    }
  });
}

void FileBridge::readUtf8File(
    std::string path,
    winrt::Microsoft::ReactNative::ReactPromise<std::string> result) noexcept {
  try {
    result.Resolve(ReadUtf8FileContents(ToWide(path)));
  } catch (std::exception const &error) {
    RejectWithUtf8(result, std::string{error.what()});
  }
}

void FileBridge::writeBase64File(
    std::string path,
    std::string base64Contents,
    winrt::Microsoft::ReactNative::ReactPromise<std::string> result) noexcept {
  try {
    WriteBytes(ToWide(path), DecodeBase64(base64Contents));
    result.Resolve(path);
  } catch (std::exception const &error) {
    RejectWithUtf8(result, std::string{error.what()});
  }
}

void EmitDroppedFilePath(std::wstring const &path) noexcept {
  if (!g_dropContext || path.empty()) {
    return;
  }

  g_dropContext.EmitJSEvent(L"RCTDeviceEventEmitter", L"ftbitshiftFileDrop", [&](const auto &writer) noexcept {
    writer.WriteObjectBegin();
    writer.WritePropertyName(L"path");
    writer.WriteString(winrt::hstring{path});
    writer.WriteObjectEnd();
  });
}

void EmitFileDragState(bool isHovering, bool isValidFile) noexcept {
  if (!g_dropContext) {
    return;
  }

  g_dropContext.EmitJSEvent(L"RCTDeviceEventEmitter", L"ftbitshiftFileDragState", [&](const auto &writer) noexcept {
    writer.WriteObjectBegin();
    writer.WritePropertyName(L"isHovering");
    writer.WriteBoolean(isHovering);
    writer.WritePropertyName(L"isValidFile");
    writer.WriteBoolean(isValidFile);
    writer.WriteObjectEnd();
  });
}

void EmitInvalidDroppedFile(std::wstring const &path) noexcept {
  if (!g_dropContext) {
    return;
  }

  g_dropContext.EmitJSEvent(L"RCTDeviceEventEmitter", L"ftbitshiftInvalidFileDrop", [&](const auto &writer) noexcept {
    writer.WriteObjectBegin();
    writer.WritePropertyName(L"path");
    writer.WriteString(winrt::hstring{path});
    writer.WriteObjectEnd();
  });
}

} // namespace FtBitshift
