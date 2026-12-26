#requires -Version 7
# Lists files (path, size, modified, created), or compares today's files with an earlier list. Read only, apart from -Out.
#   scan.ps1 -Config roots.json -Out before.tsv                     { "roots": [...], "skip": [full paths], "skipNames": [folder names] }
#   scan.ps1 -Config roots.json -Before before.tsv -Out diff.tsv    lines of A|M|D <tab> path
# The facts come with the folder listing itself, so there is no extra call per file: Node needed over 50 s where this needs a few.
param([Parameter(Mandatory)][string]$Config, [Parameter(Mandatory)][string]$Out, [string]$Before)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System; using System.Collections.Concurrent; using System.Collections.Generic; using System.IO; using System.IO.Enumeration; using System.Linq; using System.Threading.Tasks;
public static class HelperScan {
  static readonly EnumerationOptions Flat = new EnumerationOptions { IgnoreInaccessible = true, AttributesToSkip = 0, RecurseSubdirectories = false };
  // OneDrive folders carry the same mark as links, but lead nowhere else, so only real links are left out.
  static bool IsLink(string dir) { try { return new DirectoryInfo(dir).LinkTarget != null; } catch { return true; } }
  public static Dictionary<string, string> List(string[] roots, string[] skip, string[] skipNames) {
    var paths = new HashSet<string>(skip.Select(s => s.TrimEnd('\\')), StringComparer.OrdinalIgnoreCase);
    var names = new HashSet<string>(skipNames, StringComparer.OrdinalIgnoreCase);
    var found = new ConcurrentBag<List<(string, string)>>();
    var level = roots.Where(Directory.Exists).ToList();
    while (level.Count > 0) {
      var next = new ConcurrentBag<string>();
      Parallel.ForEach(level, new ParallelOptions { MaxDegreeOfParallelism = 4 }, dir => {
        var files = new List<(string, string)>();
        try {
          var all = new FileSystemEnumerable<(string path, bool isDir, bool marked, string facts)>(dir, (ref FileSystemEntry f) => (
            f.ToFullPath(), f.IsDirectory, (f.Attributes & FileAttributes.ReparsePoint) != 0,
            f.IsDirectory ? "" : f.Length + "\t" + f.LastWriteTimeUtc.Ticks + "\t" + f.CreationTimeUtc.Ticks), Flat);
          foreach (var e in all) {
            if (!e.isDir) files.Add((e.path, e.facts));
            else if (!names.Contains(Path.GetFileName(e.path)) && !paths.Contains(e.path) && !(e.marked && IsLink(e.path))) next.Add(e.path);
          }
        } catch (IOException) { } catch (UnauthorizedAccessException) { }
        if (files.Count > 0) found.Add(files);
      });
      level = next.ToList();
    }
    var result = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
    foreach (var l in found) foreach (var (p, facts) in l) result[p] = facts;
    return result;
  }
  public static void Save(Dictionary<string, string> list, string file) { File.WriteAllLines(file, list.Select(e => e.Key + "\t" + e.Value)); }
  public static void Compare(string beforeFile, Dictionary<string, string> now, string file) {
    var lines = new List<string>();
    var old = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
    foreach (var l in File.ReadLines(beforeFile)) { var i = l.IndexOf('\t'); old[l.Substring(0, i)] = l.Substring(i + 1); }
    foreach (var e in now) { if (!old.TryGetValue(e.Key, out var was)) lines.Add("A\t" + e.Key); else if (was != e.Value) lines.Add("M\t" + e.Key); }
    foreach (var p in old.Keys) if (!now.ContainsKey(p)) lines.Add("D\t" + p);
    lines.Sort((a, b) => string.Compare(a.Substring(2), b.Substring(2), StringComparison.OrdinalIgnoreCase));
    File.WriteAllLines(file, lines);
  }
}
'@
$c = Get-Content -Raw -LiteralPath $Config | ConvertFrom-Json
$now = [HelperScan]::List([string[]]@($c.roots), [string[]]@($c.skip), [string[]]@($c.skipNames))
if ($Before) { [HelperScan]::Compare($Before, $now, $Out) } else { [HelperScan]::Save($now, $Out) }
"$($now.Count) files"
