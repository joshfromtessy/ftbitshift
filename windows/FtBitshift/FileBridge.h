#pragma once

#include <NativeModules.h>

namespace FtBitshift {

void EmitDroppedFilePath(std::wstring const &path) noexcept;
void EmitFileDragState(bool isHovering, bool isValidFile) noexcept;
void EmitInvalidDroppedFile(std::wstring const &path) noexcept;

REACT_MODULE(FileBridge, L"FileBridge")
struct FileBridge {
  REACT_INIT(Initialize)
  void Initialize(winrt::Microsoft::ReactNative::ReactContext const &reactContext) noexcept;

  REACT_METHOD(pickXmlFile)
  void pickXmlFile(winrt::Microsoft::ReactNative::ReactPromise<winrt::Microsoft::ReactNative::JSValueObject> result) noexcept;

  REACT_METHOD(pickSaveFile)
  void pickSaveFile(
      std::string suggestedFileName,
      winrt::Microsoft::ReactNative::ReactPromise<std::string> result) noexcept;

  REACT_METHOD(readUtf8File)
  void readUtf8File(std::string path, winrt::Microsoft::ReactNative::ReactPromise<std::string> result) noexcept;

  REACT_METHOD(writeBase64File)
  void writeBase64File(
      std::string path,
      std::string base64Contents,
      winrt::Microsoft::ReactNative::ReactPromise<std::string> result) noexcept;

  winrt::Microsoft::ReactNative::ReactContext m_context;
};

} // namespace FtBitshift
