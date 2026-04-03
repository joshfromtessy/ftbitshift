// FtBitshift.cpp : Defines the entry point for the application.
//

#include "pch.h"
#include "FtBitshift.h"

#include "AutolinkedNativeModules.g.h"

#include "FileBridge.h"
#include "NativeModules.h"

#include <objidl.h>
#include <shellapi.h>
#include <winrt/Windows.UI.h>

namespace {
bool IsXmlFile(std::wstring const &path) {
  const auto extensionIndex = path.find_last_of(L'.');
  if (extensionIndex == std::wstring::npos) {
    return false;
  }

  std::wstring extension = path.substr(extensionIndex);
  for (auto &character : extension) {
    character = static_cast<wchar_t>(towlower(character));
  }

  return extension == L".xml";
}

std::wstring GetFirstDroppedFilePath(IDataObject *dataObject) {
  if (!dataObject) {
    return L"";
  }

  FORMATETC formatEtc{CF_HDROP, nullptr, DVASPECT_CONTENT, -1, TYMED_HGLOBAL};
  STGMEDIUM storage{};
  if (FAILED(dataObject->GetData(&formatEtc, &storage))) {
    return L"";
  }

  std::wstring path;
  const auto dropHandle = static_cast<HDROP>(GlobalLock(storage.hGlobal));
  if (dropHandle) {
    const UINT fileCount = DragQueryFileW(dropHandle, 0xFFFFFFFF, nullptr, 0);
    if (fileCount > 0) {
      const UINT pathLength = DragQueryFileW(dropHandle, 0, nullptr, 0);
      path.resize(pathLength);
      DragQueryFileW(dropHandle, 0, path.data(), pathLength + 1);
    }
    GlobalUnlock(storage.hGlobal);
  }

  ReleaseStgMedium(&storage);
  return path;
}

DWORD ResolveDropEffect(std::wstring const &path, DWORD allowedEffects) {
  if (!path.empty() && IsXmlFile(path) && (allowedEffects & DROPEFFECT_COPY)) {
    return DROPEFFECT_COPY;
  }

  return DROPEFFECT_NONE;
}

struct FileDropTarget : IDropTarget {
  LONG m_refCount{1};

  HRESULT __stdcall QueryInterface(REFIID riid, void **ppvObject) override {
    if (!ppvObject) {
      return E_POINTER;
    }

    if (riid == IID_IUnknown || riid == IID_IDropTarget) {
      *ppvObject = static_cast<IDropTarget *>(this);
      AddRef();
      return S_OK;
    }

    *ppvObject = nullptr;
    return E_NOINTERFACE;
  }

  ULONG __stdcall AddRef() override {
    return static_cast<ULONG>(InterlockedIncrement(&m_refCount));
  }

  ULONG __stdcall Release() override {
    const auto count = InterlockedDecrement(&m_refCount);
    if (count == 0) {
      delete this;
    }

    return static_cast<ULONG>(count);
  }

  HRESULT __stdcall DragEnter(IDataObject *dataObject, DWORD, POINTL, DWORD *effect) override {
    const auto path = GetFirstDroppedFilePath(dataObject);
    const bool isValid = IsXmlFile(path);
    FtBitshift::EmitFileDragState(true, isValid);
    if (effect) {
      *effect = ResolveDropEffect(path, *effect);
    }

    return S_OK;
  }

  HRESULT __stdcall DragOver(DWORD, POINTL, DWORD *effect) override {
    if (effect && (*effect & DROPEFFECT_COPY)) {
      return S_OK;
    }

    if (effect) {
      *effect = DROPEFFECT_NONE;
    }

    return S_OK;
  }

  HRESULT __stdcall DragLeave() override {
    FtBitshift::EmitFileDragState(false, false);
    return S_OK;
  }

  HRESULT __stdcall Drop(IDataObject *dataObject, DWORD, POINTL, DWORD *effect) override {
    const auto path = GetFirstDroppedFilePath(dataObject);
    FtBitshift::EmitFileDragState(false, false);

    if (effect) {
      *effect = ResolveDropEffect(path, *effect);
    }

    if (path.empty()) {
      return S_OK;
    }

    if (!IsXmlFile(path)) {
      FtBitshift::EmitInvalidDroppedFile(path);
      return S_OK;
    }

    FtBitshift::EmitDroppedFilePath(path);
    return S_OK;
  }
};

winrt::com_ptr<FileDropTarget> g_dropTarget;
} // namespace

// A PackageProvider containing any turbo modules you define within this app project
struct CompReactPackageProvider
    : winrt::implements<CompReactPackageProvider, winrt::Microsoft::ReactNative::IReactPackageProvider> {
 public: // IReactPackageProvider
  void CreatePackage(winrt::Microsoft::ReactNative::IReactPackageBuilder const &packageBuilder) noexcept {
    AddAttributedModules(packageBuilder, true);
  }
};

// The entry point of the Win32 application
_Use_decl_annotations_ int CALLBACK WinMain(HINSTANCE instance, HINSTANCE, PSTR /* commandLine */, int showCmd) {
  // Initialize WinRT
  winrt::init_apartment(winrt::apartment_type::single_threaded);
  OleInitialize(nullptr);

  // Enable per monitor DPI scaling
  SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);

  // Find the path hosting the app exe file
  WCHAR appDirectory[MAX_PATH];
  GetModuleFileNameW(NULL, appDirectory, MAX_PATH);
  PathCchRemoveFileSpec(appDirectory, MAX_PATH);

  // Create a ReactNativeWin32App with the ReactNativeAppBuilder
  auto reactNativeWin32App{winrt::Microsoft::ReactNative::ReactNativeAppBuilder().Build()};

  // Configure the initial InstanceSettings for the app's ReactNativeHost
  auto settings{reactNativeWin32App.ReactNativeHost().InstanceSettings()};
  // Register any autolinked native modules
  RegisterAutolinkedNativeModulePackages(settings.PackageProviders());
  // Register any native modules defined within this app project
  settings.PackageProviders().Append(winrt::make<CompReactPackageProvider>());

#if BUNDLE
  // Load the JS bundle from a file (not Metro):
  // Set the path (on disk) where the .bundle file is located
  settings.BundleRootPath(std::wstring(L"file://").append(appDirectory).append(L"\\Bundle\\").c_str());
  // Set the name of the bundle file (without the .bundle extension)
  settings.JavaScriptBundleFile(L"index.windows");
  // Disable hot reload
  settings.UseFastRefresh(false);
#else
  // Load the JS bundle from Metro
  settings.JavaScriptBundleFile(L"index");
  // Enable hot reload
  settings.UseFastRefresh(true);
#endif
#if _DEBUG
  // For Debug builds
  // Enable Direct Debugging of JS
  settings.UseDirectDebugger(true);
  // Enable the Developer Menu
  settings.UseDeveloperSupport(true);
#else
  // For Release builds:
  // Disable Direct Debugging of JS
  settings.UseDirectDebugger(false);
  // Disable the Developer Menu
  settings.UseDeveloperSupport(false);
#endif

  // Get the AppWindow so we can configure its initial title and size
  auto appWindow{reactNativeWin32App.AppWindow()};
  appWindow.Title(L"FtBitshift");
  appWindow.Resize({332, 548});
  const auto presenter = appWindow.Presenter().as<winrt::Microsoft::UI::Windowing::OverlappedPresenter>();
  presenter.IsResizable(false);
  presenter.IsMaximizable(false);
  const auto titleBar = appWindow.TitleBar();
  const auto titleBarBackground = winrt::Windows::UI::ColorHelper::FromArgb(255, 19, 28, 36);
  const auto titleBarForeground = winrt::Windows::UI::ColorHelper::FromArgb(255, 242, 247, 251);
  const auto titleBarInactiveForeground = winrt::Windows::UI::ColorHelper::FromArgb(255, 127, 153, 173);
  const auto titleBarButtonHover = winrt::Windows::UI::ColorHelper::FromArgb(255, 31, 119, 180);
  titleBar.BackgroundColor(titleBarBackground);
  titleBar.ForegroundColor(titleBarForeground);
  titleBar.InactiveBackgroundColor(titleBarBackground);
  titleBar.InactiveForegroundColor(titleBarInactiveForeground);
  titleBar.ButtonBackgroundColor(titleBarBackground);
  titleBar.ButtonForegroundColor(titleBarForeground);
  titleBar.ButtonHoverBackgroundColor(titleBarButtonHover);
  titleBar.ButtonHoverForegroundColor(titleBarForeground);
  titleBar.ButtonInactiveBackgroundColor(titleBarBackground);
  titleBar.ButtonInactiveForegroundColor(titleBarInactiveForeground);
  const auto hwnd = winrt::Microsoft::UI::GetWindowFromWindowId(appWindow.Id());
  const auto smallIcon = static_cast<HICON>(
      LoadImageW(instance, MAKEINTRESOURCEW(IDI_ICON1), IMAGE_ICON, 16, 16, LR_DEFAULTCOLOR));
  const auto largeIcon = static_cast<HICON>(
      LoadImageW(instance, MAKEINTRESOURCEW(IDI_ICON1), IMAGE_ICON, 32, 32, LR_DEFAULTCOLOR));
  if (smallIcon) {
    SendMessageW(hwnd, WM_SETICON, ICON_SMALL, reinterpret_cast<LPARAM>(smallIcon));
  }
  if (largeIcon) {
    SendMessageW(hwnd, WM_SETICON, ICON_BIG, reinterpret_cast<LPARAM>(largeIcon));
  }
  g_dropTarget.attach(new FileDropTarget());
  RegisterDragDrop(hwnd, g_dropTarget.get());

  // Get the ReactViewOptions so we can set the initial RN component to load
  auto viewOptions{reactNativeWin32App.ReactViewOptions()};
  viewOptions.ComponentName(L"FtBitshift");

  // Start the app
  reactNativeWin32App.Start();
  RevokeDragDrop(hwnd);
  g_dropTarget = nullptr;
  OleUninitialize();
}
