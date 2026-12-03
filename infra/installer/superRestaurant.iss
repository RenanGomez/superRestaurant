; Inno Setup 6 script for the superRestaurant local install (PLAN.md seccion 2.2, OL-62).
;
; Build (Inno Setup 6.7.4 x64):
;   ISCC.exe /DSourceDir="...\dist-release\superRestaurant-1.0.0" ^
;             /DAppVersion=1.0.0 ^
;             /DOutputDir="...\dist-installer" ^
;             infra\installer\superRestaurant.iss
;
; Installs per user (no admin) under C:\superRestaurant, points app\current at
; app\<version>, creates shortcuts, and never touches data\ on upgrade/uninstall.

#ifndef AppVersion
  #define AppVersion "0.0.0"
#endif

#ifndef SourceDir
  #define SourceDir "..\..\dist-release\superRestaurant-" + AppVersion
#endif

#ifndef OutputDir
  #define OutputDir "..\..\dist-installer"
#endif

#define AppName "superRestaurant"

[Setup]
AppId={{7E4C2D7A-9F1B-4C3E-8A55-1D2B6F0C9A31}
AppName={#AppName}
AppVersion={#AppVersion}
AppVerName={#AppName} {#AppVersion}
VersionInfoVersion={#AppVersion}
AppPublisher=superRestaurant
; Per-user install: no elevation, HKCU uninstall entry, per-user shortcuts.
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
DefaultDirName=C:\superRestaurant
DefaultGroupName={#AppName}
DisableProgramGroupPage=yes
UsePreviousAppDir=yes
AllowNoIcons=yes
OutputDir={#OutputDir}
OutputBaseFilename={#AppName}-{#AppVersion}-setup
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
CloseApplications=no
ChangesEnvironment=no

[Tasks]
Name: "desktopicon"; Description: "Crear un acceso directo en el escritorio"; GroupDescription: "Accesos directos adicionales:"; Flags: checkedonce

[Files]
; Bundle layout produced by tools/release/bundle.mjs.
Source: "{#SourceDir}\app\{#AppVersion}\*"; DestDir: "{app}\app\{#AppVersion}"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "{#SourceDir}\runtime\*"; DestDir: "{app}\runtime"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "{#SourceDir}\*.bat"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#SourceDir}\INVENTARIO.sha256"; DestDir: "{app}"; Flags: ignoreversion

[Dirs]
; Created only when missing; never removed by the uninstaller.
Name: "{app}\data"; Flags: uninsneveruninstall
Name: "{app}\data\pgdata"; Flags: uninsneveruninstall
Name: "{app}\data\storage"; Flags: uninsneveruninstall
Name: "{app}\data\config"; Flags: uninsneveruninstall
Name: "{app}\data\logs"; Flags: uninsneveruninstall
Name: "{app}\data\backups"; Flags: uninsneveruninstall
Name: "{app}\data\ca"; Flags: uninsneveruninstall

[Icons]
Name: "{group}\Iniciar superRestaurant"; Filename: "{app}\Iniciar superRestaurant.bat"; WorkingDir: "{app}"; Comment: "Inicia el servidor local"
Name: "{group}\Detener superRestaurant"; Filename: "{app}\Detener.bat"; WorkingDir: "{app}"; Comment: "Detiene el servidor local"
Name: "{group}\Estado"; Filename: "{app}\Estado.bat"; WorkingDir: "{app}"; Comment: "Muestra el estado del servidor local"
Name: "{group}\Desinstalar superRestaurant"; Filename: "{uninstallexe}"
Name: "{autodesktop}\superRestaurant"; Filename: "{app}\Iniciar superRestaurant.bat"; WorkingDir: "{app}"; Tasks: desktopicon

[Run]
Filename: "{app}\Iniciar superRestaurant.bat"; Description: "Iniciar superRestaurant ahora"; Flags: postinstall nowait skipifsilent unchecked shellexec

[UninstallDelete]
; app\current is removed in [Code] before this section runs, so this never
; traverses the junction into a live version directory.
Type: filesandordirs; Name: "{app}\app"
Type: filesandordirs; Name: "{app}\runtime"

[Code]
function RunCmd(const Params: String): Boolean;
var
  ResultCode: Integer;
begin
  Result :=
    Exec(
      ExpandConstant('{cmd}'),
      Params,
      '',
      SW_HIDE,
      ewWaitUntilTerminated,
      ResultCode
    ) and (ResultCode = 0);
end;

// `rmdir` (no /S) removes the junction itself and never its target.
function RemoveCurrentLink(const LinkPath: String): Boolean;
begin
  Result := RunCmd('/C rmdir "' + LinkPath + '"');
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  LinkPath, TargetPath: String;
begin
  if CurStep <> ssPostInstall then
    Exit;

  LinkPath := ExpandConstant('{app}\app\current');
  TargetPath := ExpandConstant('{app}\app\{#AppVersion}');

  // Unconditional: also clears a broken junction.
  RemoveCurrentLink(LinkPath);

  if not RunCmd('/C mklink /J "' + LinkPath + '" "' + TargetPath + '"') then
    MsgBox(
      'No se pudo crear el enlace app\current. La instalacion quedo completa, ' +
      'pero superRestaurant no podra iniciar hasta repararla. Reinstala la aplicacion.',
      mbError,
      MB_OK
    );
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if CurUninstallStep <> usUninstall then
    Exit;

  RemoveCurrentLink(ExpandConstant('{app}\app\current'));
end;
