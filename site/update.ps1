# DigiSign updater for Windows.
#
# Finds the DigiSign apps installed on this PC (Display and/or Control Center),
# compares them with the latest GitHub Release, and silently installs any newer
# version. Settings, accounts and media are kept. Run it from PowerShell:
#
#   irm https://<this-site>/update.ps1 | iex
#
# Optional: $DigiSignForce=$true reinstalls even when already up to date.

& {
    $ErrorActionPreference = 'Stop'
    $ProgressPreference = 'SilentlyContinue'
    $repo = 'aperryman99/DigiSign'

    try {
        [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    } catch { }

    function Write-Step($text) { Write-Host "==> $text" -ForegroundColor Cyan }

    function Get-InstalledVersion($displayName) {
        $roots = @(
            'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*',
            'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*',
            'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*'
        )
        foreach ($root in $roots) {
            $hit = Get-ItemProperty -Path $root -ErrorAction SilentlyContinue |
                Where-Object { $_.DisplayName -eq $displayName } | Select-Object -First 1
            if ($hit) { return "$($hit.DisplayVersion)" }
        }
        return $null
    }

    function ConvertTo-Version($text) {
        $clean = ("$text" -replace '^[vV]', '') -replace '[-+].*$', ''
        $v = $null
        if ([version]::TryParse($clean, [ref]$v)) { return $v }
        return $null
    }

    try {
        Write-Host ''
        Write-Host 'DigiSign updater' -ForegroundColor White
        Write-Host '----------------'

        if ($env:OS -ne 'Windows_NT') { throw 'DigiSign runs on Windows only.' }

        $apps = @(
            @{ Name = 'DigiSign Display';        Prefix = 'DigiSign-Display-Setup-' },
            @{ Name = 'DigiSign Control Center'; Prefix = 'DigiSign-Control-Center-Setup-' }
        )
        $installed = @()
        foreach ($app in $apps) {
            $ver = Get-InstalledVersion $app.Name
            if ($ver) {
                $app.Version = $ver
                $installed += $app
                Write-Host "Found $($app.Name) $ver"
            }
        }
        if (-not $installed) {
            throw 'No DigiSign app is installed on this PC. Use the install command instead.'
        }

        Write-Step 'Checking the latest release'
        $headers = @{ 'User-Agent' = 'DigiSign-Updater'; 'Accept' = 'application/vnd.github+json' }
        try {
            $release = Invoke-RestMethod -Uri "https://api.github.com/repos/$repo/releases/latest" -Headers $headers
        } catch {
            if ("$($_.Exception.Message)" -match '404') { throw "No DigiSign release has been published yet. See https://github.com/$repo/releases" }
            throw "Couldn't read the latest release from GitHub ($($_.Exception.Message)). Check the internet connection."
        }
        $latest = ConvertTo-Version $release.tag_name
        Write-Host "Latest release is $($release.tag_name)"

        $force = [bool](Get-Variable -Name DigiSignForce -ValueOnly -ErrorAction SilentlyContinue)
        $updated = 0
        foreach ($app in $installed) {
            $current = ConvertTo-Version $app.Version
            if (-not $force -and $latest -and $current -and $current -ge $latest) {
                Write-Host "$($app.Name) is up to date." -ForegroundColor Green
                continue
            }

            $asset = $release.assets | Where-Object { $_.name -like "$($app.Prefix)*.exe" } | Select-Object -First 1
            if (-not $asset) { Write-Host "The latest release has no $($app.Name) installer, skipping." -ForegroundColor Yellow; continue }

            $file = Join-Path $env:TEMP $asset.name
            Write-Step "Downloading $($asset.name) ($([math]::Round($asset.size / 1MB, 1)) MB)"
            Invoke-WebRequest -Uri $asset.browser_download_url -OutFile $file -UseBasicParsing -Headers @{ 'User-Agent' = 'DigiSign-Updater' }
            if ((Get-Item $file).Length -ne $asset.size) { throw 'The download was incomplete. Please run the command again.' }
            Unblock-File -Path $file -ErrorAction SilentlyContinue

            Write-Step "Updating $($app.Name) $($app.Version) -> $($release.tag_name) (Windows will ask for admin rights)"
            try {
                # /S silent; --updated keeps the user's shortcut choices; --force-run restarts the app afterwards.
                $proc = Start-Process -FilePath $file -ArgumentList '/S', '--updated', '--force-run' -Verb RunAs -Wait -PassThru
            } catch {
                throw "The installer didn't start. Admin rights are needed to update DigiSign. ($($_.Exception.Message))"
            }
            Remove-Item $file -Force -ErrorAction SilentlyContinue
            if ($proc.ExitCode -ne 0) { throw "The $($app.Name) installer stopped with code $($proc.ExitCode)." }
            Write-Host "$($app.Name) updated to $($release.tag_name)." -ForegroundColor Green
            $updated++
        }

        Write-Host ''
        if ($updated) { Write-Host "Done. $updated app(s) updated; settings and media were kept." -ForegroundColor Green }
        else { Write-Host 'Everything is already up to date.' -ForegroundColor Green }
    } catch {
        Write-Host ''
        Write-Host "Update failed: $($_.Exception.Message)" -ForegroundColor Red
    }
}
