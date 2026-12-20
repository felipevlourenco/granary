#ifndef TestVersion
  #error TestVersion is required
#endif
#ifndef PackageDir
  #error PackageDir is required
#endif
#ifndef InstallerDir
  #error InstallerDir is required
#endif

[Setup]
AppId=GranaryWindowsX64Test
AppName=Granary Windows Test
AppVersion={#TestVersion}
DefaultDirName={localappdata}\Programs\Granary Windows Test
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0.22000
SetupIconFile=Granary.ico
UninstallDisplayIcon={app}\Granary.exe
OutputDir={#InstallerDir}
OutputBaseFilename=Granary-Windows-x64-test-{#TestVersion}
Compression=lzma2/fast
SolidCompression=yes

[Files]
Source: "{#PackageDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\Granary Windows Test"; Filename: "{app}\Granary.exe"; Parameters: "--user-data-dir=""{localappdata}\Granary Windows Test\test-data"""
