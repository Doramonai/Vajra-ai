/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Zero-dependency ZIP Packager & Android Studio / Capacitor APK Bundle Builder
 * Generates valid standard ZIP archives directly in-browser for instant download.
 */

import JSZip from 'jszip';
import { DevLabFile } from '../types';

export interface ZipEntryInput {
  path?: string;
  name?: string;
  content: string | Uint8Array;
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Builds a valid ZIP archive Blob (Store mode 0, universal compatibility)
 */
export function buildZipBlob(entries: ZipEntryInput[]): Blob {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const rawEntry of entries) {
    const rawPath = rawEntry.path || rawEntry.name || 'file.txt';
    const cleanPath = rawPath.replace(/^\/+/, '');
    const nameBytes = encoder.encode(cleanPath);
    const dataBytes =
      typeof rawEntry.content === 'string'
        ? encoder.encode(rawEntry.content)
        : rawEntry.content;
    const crc = crc32(dataBytes);

    // Local File Header (30 bytes + name)
    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true); // Local file header signature
    lv.setUint16(4, 20, true); // Version needed to extract
    lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    lv.setUint16(8, 0, true); // Compression: 0 (store)
    lv.setUint16(10, 0, true); // Mod time
    lv.setUint16(12, 0x5421, true); // Mod date
    lv.setUint32(14, crc, true);
    lv.setUint32(18, dataBytes.length, true);
    lv.setUint32(22, dataBytes.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true); // Extra length
    localHeader.set(nameBytes, 30);

    localParts.push(localHeader, dataBytes);

    // Central Directory Header (46 bytes + name)
    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0x5421, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, dataBytes.length, true);
    cv.setUint32(24, dataBytes.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);

    centralParts.push(centralHeader);
    offset += localHeader.length + dataBytes.length;
  }

  let centralSize = 0;
  for (const part of centralParts) centralSize += part.length;

  // End of Central Directory Record (22 bytes)
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  return new Blob([...localParts, ...centralParts, eocd] as BlobPart[], {
    type: 'application/zip',
  });
}

function sanitizeZipEntryPath(rawPath: string): string {
  const normalized = String(rawPath || 'file.txt')
    .replace(/\\/g, '/')
    .replace(/^[a-zA-Z]:/, '')
    .split('/')
    .filter((segment) => segment.length > 0 && segment !== '.' && segment !== '..')
    .join('/');
  return normalized || 'file.txt';
}

/**
 * Creates a JSZip archive instance from multi-file entries with safe relative path sanitization.
 */
export async function createProjectZipArchive(entries: ZipEntryInput[]): Promise<JSZip> {
  const zip = new JSZip();
  const seen = new Set<string>();
  for (const rawEntry of entries) {
    const rawPath = rawEntry.path || rawEntry.name || 'file.txt';
    const cleanPath = sanitizeZipEntryPath(rawPath);
    if (!cleanPath || seen.has(cleanPath)) continue;
    seen.add(cleanPath);
    zip.file(cleanPath, rawEntry.content);
  }
  return zip;
}

/**
 * Builds a DEFLATE-compressed .zip Blob client-side using JSZip for 1-click project export.
 */
export async function buildProjectZipWithJsZip(entries: ZipEntryInput[]): Promise<Blob> {
  const zip = await createProjectZipArchive(entries);
  return zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });
}

function sanitizePackageSlug(title: string): string {
  const ascii = (title || 'tattvaapp')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 18);
  return ascii && /^[a-z]/.test(ascii) ? ascii : `app${ascii || 'builder'}`;
}

export interface AndroidApkBundleOptions {
  projectTitle?: string;
  appTitle?: string;
  previewHtml?: string;
  htmlContent?: string;
  files?: DevLabFile[];
}

/**
 * Generates a complete Capacitor + Android Studio Gradle APK-ready source bundle
 * alongside the generated web/fullstack files. Supports both options object and positional params.
 */
export function buildAndroidApkBundleEntries(
  titleOrOptions: string | AndroidApkBundleOptions,
  maybeHtml?: string,
  maybeFiles: DevLabFile[] = []
): ZipEntryInput[] {
  let projectTitle = 'Tattva Studio App';
  let previewHtml = '';
  let projectFiles: DevLabFile[] = [];

  if (typeof titleOrOptions === 'string') {
    projectTitle = titleOrOptions;
    previewHtml = maybeHtml || '';
    projectFiles = maybeFiles || [];
  } else if (titleOrOptions && typeof titleOrOptions === 'object') {
    projectTitle = titleOrOptions.projectTitle || titleOrOptions.appTitle || 'Tattva Studio App';
    previewHtml = titleOrOptions.previewHtml || titleOrOptions.htmlContent || '';
    projectFiles = titleOrOptions.files || [];
  }

  const slug = sanitizePackageSlug(projectTitle);
  const appId = `com.tattva.${slug}`;
  const cleanTitle = (projectTitle || 'Tattva Studio App').replace(/[<>"&]/g, '').slice(0, 48);

  const webManifest = JSON.stringify(
    {
      name: cleanTitle,
      short_name: cleanTitle.slice(0, 14),
      start_url: './index.html',
      display: 'standalone',
      background_color: '#08090C',
      theme_color: '#8b5cf6',
      orientation: 'portrait',
    },
    null,
    2
  );

  const capacitorConfig = JSON.stringify(
    {
      appId,
      appName: cleanTitle,
      webDir: 'www',
      bundledWebRuntime: false,
      android: {
        allowMixedContent: true,
        backgroundColor: '#08090C',
      },
    },
    null,
    2
  );

  const pkgJson = JSON.stringify(
    {
      name: slug,
      version: '1.0.0',
      description: `${cleanTitle} - Generated by Tattva/Vajra Development Lab`,
      scripts: {
        'android:sync': 'npx cap sync android',
        'android:open': 'npx cap open android',
        'apk:debug': 'cd android && ./gradlew assembleDebug',
      },
      dependencies: {
        '@capacitor/android': '^6.0.0',
        '@capacitor/core': '^6.0.0',
      },
      devDependencies: {
        '@capacitor/cli': '^6.0.0',
      },
    },
    null,
    2
  );

  const androidManifest = `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">
    <uses-permission android:name="android.permission.INTERNET" />
    <application
        android:allowBackup="true"
        android:label="${cleanTitle}"
        android:supportsRtl="true"
        android:theme="@style/Theme.AppCompat.NoActionBar">
        <activity
            android:name=".MainActivity"
            android:configChanges="orientation|keyboardHidden|keyboard|screenSize|locale|smallestScreenSize|screenLayout|uiMode"
            android:exported="true"
            android:launchMode="singleTask">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
        </activity>
    </application>
</manifest>
`;

  const mainActivityKt = `package ${appId}

import android.os.Bundle
import com.getcapacitor.BridgeActivity

class MainActivity : BridgeActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
    }
}
`;

  const appBuildGradle = `apply plugin: 'com.android.application'

android {
    namespace "${appId}"
    compileSdk 34
    defaultConfig {
        applicationId "${appId}"
        minSdk 24
        targetSdk 34
        versionCode 1
        versionName "1.0.0"
    }
    buildTypes {
        release {
            minifyEnabled false
            proguardFiles getDefaultProguardFile('proguard-android.txt'), 'proguard-rules.pro'
        }
    }
}

dependencies {
    implementation 'androidx.appcompat:appcompat:1.6.1'
    implementation project(':capacitor-android')
}
`;

  const rootBuildGradle = `buildscript {
    repositories {
        google()
        mavenCentral()
    }
    dependencies {
        classpath 'com.android.tools.build:gradle:8.3.0'
        classpath 'org.jetbrains.kotlin:kotlin-gradle-plugin:1.9.22'
    }
}

allprojects {
    repositories {
        google()
        mavenCentral()
    }
}
`;

  const readme = `# ${cleanTitle} — Android APK & Web Project Bundle

Generated inside **Tattva / Vajra Development Lab**.

## Option 1: Instant Run (Browser / Android Chrome PWA)
Open \`www/index.html\` directly in Chrome/Edge, or host the \`www/\` folder to install on Android via **"Add to Home Screen"**.

## Option 2: Build Signed / Debug Android APK (.apk)
1. Install Node.js & Android SDK (or open \`android/\` in **Android Studio**).
2. Run:
   \`\`\`bash
   npm install
   npx cap sync android
   cd android && ./gradlew assembleDebug
   \`\`\`
3. Your compiled APK will be created at:
   \`android/app/build/outputs/apk/debug/app-debug.apk\`
`;

  const entries: ZipEntryInput[] = [
    { path: 'www/index.html', name: 'www/index.html', content: previewHtml },
    { path: 'www/manifest.webmanifest', name: 'www/manifest.webmanifest', content: webManifest },
    { path: 'capacitor.config.json', name: 'capacitor.config.json', content: capacitorConfig },
    { path: 'package.json', name: 'package.json', content: pkgJson },
    { path: 'README_BUILD_APK.md', name: 'README_BUILD_APK.md', content: readme },
    { path: 'android/build.gradle', name: 'android/build.gradle', content: rootBuildGradle },
    { path: 'android/settings.gradle', name: 'android/settings.gradle', content: `include ':app'\n` },
    { path: 'android/app/build.gradle', name: 'android/app/build.gradle', content: appBuildGradle },
    { path: 'android/app/src/main/AndroidManifest.xml', name: 'android/app/src/main/AndroidManifest.xml', content: androidManifest },
    {
      path: `android/app/src/main/java/com/tattva/${slug}/MainActivity.kt`,
      name: `android/app/src/main/java/com/tattva/${slug}/MainActivity.kt`,
      content: mainActivityKt,
    },
  ];

  const existingPaths = new Set(entries.map((e) => e.path || e.name));
  for (const f of projectFiles) {
    const clean = f.path.replace(/^\/+/, '');
    if (!clean) continue;
    const targetPath = existingPaths.has(clean) ? `src/${clean}` : clean;
    if (!existingPaths.has(targetPath)) {
      entries.push({ path: targetPath, name: targetPath, content: f.content });
      existingPaths.add(targetPath);
    }
  }

  return entries;
}
