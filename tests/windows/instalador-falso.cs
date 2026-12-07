// El instalador de pruebas de actualizar_native.mjs: hace lo que el de Mozilla con /S, pero sin tocar el
// registro de Windows. Copia la versión nueva (KITSUNE_PRUEBA_ORIGEN) encima de /InstallDirectoryPath, reintentando los
// archivos en uso durante 20 s, y lo apunta todo en KITSUNE_PRUEBA_REGISTRO (también quién tiene abierto un archivo en
// uso, con el Restart Manager de Windows).
using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

class InstaladorFalso {
  [StructLayout(LayoutKind.Sequential)] struct RM_UNIQUE_PROCESS { public int dwProcessId; public System.Runtime.InteropServices.ComTypes.FILETIME ProcessStartTime; }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct RM_PROCESS_INFO {
    public RM_UNIQUE_PROCESS Process;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)] public string strAppName;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 64)] public string strServiceShortName;
    public int ApplicationType; public uint AppStatus; public uint TSSessionId; [MarshalAs(UnmanagedType.Bool)] public bool bRestartable;
  }
  [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)] static extern int RmStartSession(out uint handle, int flags, StringBuilder key);
  [DllImport("rstrtmgr.dll")] static extern int RmEndSession(uint handle);
  [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)] static extern int RmRegisterResources(uint handle, uint nFiles, string[] files, uint nApps, RM_UNIQUE_PROCESS[] apps, uint nServices, string[] services);
  [DllImport("rstrtmgr.dll")] static extern int RmGetList(uint handle, out uint needed, ref uint count, [In, Out] RM_PROCESS_INFO[] info, ref uint reasons);

  /** Quién tiene abierto el archivo: «pid nombre (línea de órdenes)». */
  static string Quien(string archivo) {
    uint sesion; var clave = new StringBuilder(64);
    if (RmStartSession(out sesion, 0, clave) != 0) return "?";
    try {
      if (RmRegisterResources(sesion, 1, new[] { archivo }, 0, null, 0, null) != 0) return "?";
      uint hace = 0, cuantos = 0, razones = 0;
      RM_PROCESS_INFO[] lista = null;
      int r = RmGetList(sesion, out hace, ref cuantos, null, ref razones);
      if (r == 234) { lista = new RM_PROCESS_INFO[hace]; cuantos = hace; r = RmGetList(sesion, out hace, ref cuantos, lista, ref razones); }
      if (r != 0 || lista == null) return "nadie (" + r + ")";
      var partes = new StringBuilder();
      for (int i = 0; i < cuantos; i++) {
        int pid = lista[i].Process.dwProcessId;
        string linea = "";
        try { using (var p = System.Diagnostics.Process.GetProcessById(pid)) linea = p.StartTime.ToString("HH:mm:ss.fff"); } catch { linea = "ya no"; }
        partes.Append(pid + " " + lista[i].strAppName + " (empezó " + linea + "); ");
      }
      return partes.ToString();
    } finally { RmEndSession(sesion); }
  }

  static string registro;
  static void Apunta(string texto) {
    File.AppendAllText(registro, DateTime.Now.ToString("HH:mm:ss.fff") + " " + texto + Environment.NewLine);
  }
  static int Main(string[] args) {
    registro = Environment.GetEnvironmentVariable("KITSUNE_PRUEBA_REGISTRO");
    string origen = Environment.GetEnvironmentVariable("KITSUNE_PRUEBA_ORIGEN");
    string destino = null;
    bool silencio = false;
    foreach (string a in args) {
      if (a.StartsWith("/InstallDirectoryPath=")) destino = a.Substring(22).Trim('"');
      if (a == "/S") silencio = true;
    }
    Apunta("empieza /S=" + silencio + " destino=" + destino + " args=" + string.Join(" | ", args));
    if (!silencio || destino == null || origen == null) { Apunta("fin 2"); return 2; }
    Thread.Sleep(8000);
    int enUso = 0;
    foreach (string archivo in Directory.GetFiles(origen, "*", SearchOption.AllDirectories)) {
      string relativo = archivo.Substring(origen.Length).TrimStart('\\');
      string meta = Path.Combine(destino, relativo);
      Directory.CreateDirectory(Path.GetDirectoryName(meta));
      DateTime tope = DateTime.Now.AddSeconds(20);
      for (;;) {
        try { File.Copy(archivo, meta, true); break; }
        catch (IOException) {
          if (DateTime.Now > tope) { Apunta("en uso, sin poder: " + relativo + " · lo tiene: " + Quien(meta)); Apunta("fin 1"); return 1; }
          if (enUso++ == 0) Apunta("en uso: " + relativo + " · lo tiene: " + Quien(meta));
          Thread.Sleep(250);
        }
      }
    }
    Apunta("fin 0 (reintentos por archivos en uso: " + enUso + ")");
    return 0;
  }
}
