# DigiSign installer for Windows.
#
# Downloads the latest DigiSign installer from GitHub Releases and runs it.
# Run it from PowerShell:
#
#   irm https://<this-site>/install.ps1 | iex                                # asks which app
#   $DigiSignRole='Display'; irm https://<this-site>/install.ps1 | iex       # screen PCs
#   $DigiSignRole='Control'; irm https://<this-site>/install.ps1 | iex       # the Control Center PC
#
# Optional: $DigiSignQuiet=$true installs silently with default options.

& {
    $ErrorActionPreference = 'Stop'
    $ProgressPreference = 'SilentlyContinue'   # Invoke-WebRequest is far faster without the progress bar
    $repo = 'aperryman99/DigiSign'

    # Windows PowerShell 5.1 may default to TLS 1.0, which GitHub refuses.
    try {
        [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    } catch { }

    function Write-Step($text) { Write-Host "==> $text" -ForegroundColor Cyan }

    try {
        Write-Host ''
        Write-Host 'DigiSign installer' -ForegroundColor White
        Write-Host '------------------'

        if ($env:OS -ne 'Windows_NT') { throw 'DigiSign installs on Windows only.' }
        if (-not [Environment]::Is64BitOperatingSystem) { throw 'DigiSign needs 64-bit Windows.' }

        # Which app? Taken from $DigiSignRole if the caller set it, otherwise ask.
        $role = "$(Get-Variable -Name DigiSignRole -ValueOnly -ErrorAction SilentlyContinue)"
        if (-not $role) {
            Write-Host ''
            Write-Host '  1) DigiSign Display         - for every screen PC'
            Write-Host '  2) DigiSign Control Center  - for the one PC that manages content'
            Write-Host ''
            $choice = Read-Host 'Install which app? [1/2]'
            $role = switch ($choice.Trim()) { '1' { 'Display' } '2' { 'Control' } default { '' } }
            if (-not $role) { throw "Please answer 1 or 2 (you typed '$choice')." }
        }
        switch -Regex ($role) {
            '^(display|slave|screen)$'           { $prefix = 'DigiSign-Display-Setup-';        $name = 'DigiSign Display' }
            '^(control|controlcenter|master)$'   { $prefix = 'DigiSign-Control-Center-Setup-'; $name = 'DigiSign Control Center' }
            default { throw "Unknown DigiSignRole '$role'. Use 'Display' or 'Control'." }
        }

        Write-Step "Finding the latest $name release"
        $headers = @{ 'User-Agent' = 'DigiSign-Installer'; 'Accept' = 'application/vnd.github+json' }
        try {
            $release = Invoke-RestMethod -Uri "https://api.github.com/repos/$repo/releases/latest" -Headers $headers
        } catch {
            if ("$($_.Exception.Message)" -match '404') { throw "No DigiSign release has been published yet. See https://github.com/$repo/releases" }
            throw "Couldn't read the latest release from GitHub ($($_.Exception.Message)). Check the internet connection, or download the installer from https://github.com/$repo/releases"
        }
        $asset = $release.assets | Where-Object { $_.name -like "$prefix*.exe" } | Select-Object -First 1
        if (-not $asset) { throw "The latest release ($($release.tag_name)) has no $name installer. See https://github.com/$repo/releases" }

        $file = Join-Path $env:TEMP $asset.name
        $sizeMb = [math]::Round($asset.size / 1MB, 1)
        Write-Step "Downloading $($asset.name) ($sizeMb MB)"
        Invoke-WebRequest -Uri $asset.browser_download_url -OutFile $file -UseBasicParsing -Headers @{ 'User-Agent' = 'DigiSign-Installer' }
        if ((Get-Item $file).Length -ne $asset.size) { throw 'The download was incomplete. Please run the command again.' }
        Unblock-File -Path $file -ErrorAction SilentlyContinue

        $quiet = [bool](Get-Variable -Name DigiSignQuiet -ValueOnly -ErrorAction SilentlyContinue)
        $installerArgs = if ($quiet) { @('/S', '--force-run') } else { @() }

        Write-Step "Running the installer (Windows will ask for admin rights)"
        $startArgs = @{ FilePath = $file; Verb = 'RunAs'; Wait = $true; PassThru = $true }
        if ($installerArgs) { $startArgs.ArgumentList = $installerArgs }
        try {
            $proc = Start-Process @startArgs
        } catch {
            throw "The installer didn't start. Admin rights are needed to install DigiSign. ($($_.Exception.Message))"
        }
        Remove-Item $file -Force -ErrorAction SilentlyContinue

        if ($proc.ExitCode -ne 0) { throw "The installer stopped with code $($proc.ExitCode)." }

        Write-Host ''
        Write-Host "$name $($release.tag_name) is installed." -ForegroundColor Green
        if ($name -eq 'DigiSign Control Center') {
            Write-Host 'First sign-in: root / testing123! (you will be asked to choose a new password).'
            Write-Host 'The admin site is also at http://<this-pc-ip>:7845/ from any browser on the network.'
        } else {
            Write-Host 'The display finds the Control Center on the network by itself and starts at every login.'
        }
    } catch {
        Write-Host ''
        Write-Host "Install failed: $($_.Exception.Message)" -ForegroundColor Red
    }
}
