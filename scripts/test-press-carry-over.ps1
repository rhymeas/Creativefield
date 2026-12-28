<#
  The first start of a new minor version asks "Use your settings from version X.Y?" (desktop/main.mjs
  offerCarryOver). On a test machine nobody answers, so the update check presses "Use my X.Y settings" as a
  person would. Returns $true when it pressed; $false while no such button is on screen.
#>
param([string]$ProcessName = "CreativeField")
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$ids = @(Get-Process -Name $ProcessName -ErrorAction SilentlyContinue | ForEach-Object Id)
if (-not $ids.Count) { return $false }
$automation = [System.Windows.Automation.AutomationElement]
$all = [System.Windows.Automation.Condition]::TrueCondition
$user32 = Add-Type -Name Press -Namespace CreativeFieldTest -PassThru -MemberDefinition '[DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr window, uint message, IntPtr wParam, IntPtr lParam);'
foreach ($window in $automation::RootElement.FindAll([System.Windows.Automation.TreeScope]::Children, $all)) {
  if ($ids -notcontains $window.Current.ProcessId) { continue }
  # Windows draws these as command links, which the accessibility tree lists as panes without a press action.
  foreach ($element in $window.FindAll([System.Windows.Automation.TreeScope]::Descendants, $all)) {
    if ($element.Current.Name -notmatch '^Use my [\d.]+ settings$' -or -not $element.Current.NativeWindowHandle) { continue }
    $name = $element.Current.Name
    [void]$user32::SendMessage([IntPtr]$element.Current.NativeWindowHandle, 0x00F5, [IntPtr]::Zero, [IntPtr]::Zero)  # BM_CLICK
    Write-Host "pressed: $name"
    return $true
  }
}
return $false
