#!/usr/bin/env node

import { execSync } from 'child_process';

// Set console to UTF-8 on Windows BEFORE any other imports
if (process.platform === 'win32') {
    try {
        execSync('chcp 65001', { stdio: 'pipe' });
    } catch (e) {
        // Ignore if chcp fails
    }
    process.env.VIPS_WARNING = '0';
    process.env.GI_TYPELIB_PATH = '';
}

import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import readlineSync from 'readline-sync';
import chalk from 'chalk';
import ora from 'ora';
import { glob } from 'glob';
import sharp from 'sharp';
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, weld, simplify, textureCompress, draco, quantize, prune } from '@gltf-transform/functions';
import { MeshoptSimplifier } from 'meshoptimizer';
import draco3d from 'draco3dgltf';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Configuration
const CONFIG = {
    tempDir: path.join(process.cwd(), '.q-glb_compressor_temp'),
    outputSuffix: '_optimized',
    textureFormats: ['jpg', 'png', 'webp', 'ktx2'],
    jpegQuality: 85,
    ktx2Quality: 128,
    dracoOptions: {
        quantizePosition: 14,
        quantizeNormal: 10,
        quantizeTexcoord: 12,
        quantizeColor: 8
    },
    quantizeLevels: {
        low: {
            quantizePosition: 14,
            quantizeNormal: 12,
            quantizeTexcoord: 14,
            quantizeColor: 10,
            quantizeWeight: 10
        },
        medium: {
            quantizePosition: 12,
            quantizeNormal: 10,
            quantizeTexcoord: 12,
            quantizeColor: 8,
            quantizeWeight: 8
        },
        high: {
            quantizePosition: 10,
            quantizeNormal: 8,
            quantizeTexcoord: 10,
            quantizeColor: 8,
            quantizeWeight: 8
        }
    },
    settingsFile: path.join(process.cwd(), '.glb_compressor_settings.json'),
    localesDir: path.join(__dirname, 'locales')
};

// Load localization
let translations = {};
let currentLocale = 'en';

async function loadTranslations(locale = 'en') {
    try {
        const filePath = path.join(CONFIG.localesDir, `${locale}.json`);
        const data = await fs.readFile(filePath, { encoding: 'utf8' });
        translations = JSON.parse(data);
        currentLocale = locale;
        return true;
    } catch {
        // Fallback to English or use hardcoded strings
        translations = {};
        currentLocale = 'en';
        return false;
    }
}

// Translation helper with parameter support
function t(key, defaultText, ...params) {
    let text = translations[key] || defaultText;
    // Replace {0}, {1}, {2} etc with parameters
    if (params.length > 0) {
        for (let i = 0; i < params.length; i++) {
            text = text.replace(`{${i}}`, params[i]);
        }
    }
    return text;
}

// Get yes/no characters for current language
function getYesNo() {
    const yes = t('general.yesChar', 'y');
    const no = t('general.noChar', 'n');
    const defaultNo = t('general.defaultNo', 'n');
    return { yes, no, defaultNo };
}

// Ask yes/no question with localized characters
function askYesNo(message, defaultValue = false) {
    const { yes, no } = getYesNo();
    const yesUpper = yes.toUpperCase();
    const noUpper = no.toUpperCase();
    const defaultChar = defaultValue ? yes : no;
    
    const answer = readlineSync.question(
        `${message} (${yes}/${no}) [${defaultChar}]: `,
        {
            limit: [yes, no, yesUpper, noUpper, ''],
            defaultInput: defaultChar
        }
    );
    
    return answer.toLowerCase() === yes.toLowerCase();
}

// Check if console supports Unicode properly
function canDisplayUnicode() {
    // Windows console often has issues with complex Unicode
    if (process.platform === 'win32') {
        // Check if we're in Windows Terminal (better Unicode support)
        return process.env.WT_SESSION || process.env.TERM_PROGRAM === 'vscode';
    }
    return true;
}

// Get available languages
async function getAvailableLanguages() {
    const languages = [
        { name: 'English', value: 'en' } // English is always available (hardcoded)
    ];
    
    const useUnicode = canDisplayUnicode();
    
    try {
        await fs.access(CONFIG.localesDir);
        const files = await fs.readdir(CONFIG.localesDir);
        
        for (const file of files) {
            if (file.endsWith('.json')) {
                const locale = file.replace('.json', '');
                if (locale !== 'en') { // Skip English as it's already added
                    // Try to read language name from file
                    try {
                        const filePath = path.join(CONFIG.localesDir, file);
                        const data = await fs.readFile(filePath, { encoding: 'utf8' });
                        const langData = JSON.parse(data);
                        let langName = langData['language.name'] || locale.toUpperCase();
                        
                        // Use ASCII fallback for problematic languages on Windows console
                        if (!useUnicode) {
                            const asciiName = langData['language.asciiName'] || langData['language.name'];
                            // Check if name contains non-ASCII characters
                            if (!/^[\x00-\x7F]*$/.test(langName)) {
                                langName = asciiName || locale.toUpperCase();
                            }
                        }
                        
                        languages.push({ name: langName, value: locale });
                    } catch {
                        // Use file name if can't read
                        languages.push({ name: locale.toUpperCase(), value: locale });
                    }
                }
            }
        }
    } catch {
        // If locales directory doesn't exist, only English is available
    }
    
    return languages;
}

// Save settings
async function saveSettings(settings) {
    try {
        await fs.writeFile(CONFIG.settingsFile, JSON.stringify(settings, null, 2));
    } catch (error) {
        console.error(chalk.red('Error saving settings:', error));
    }
}

// Load settings
async function loadSettings() {
    try {
        const data = await fs.readFile(CONFIG.settingsFile, 'utf8');
        return JSON.parse(data);
    } catch {
        return null;
    }
}

// Check if KTX-Software is installed
function checkKTX2Support() {
    try {
        execSync('toktx --version', { stdio: 'ignore' });
        return true;
    } catch {
        return false;
    }
}

const hasKTX2 = checkKTX2Support();

// Language selection using readline-sync
async function selectLanguage() {
    // Set UTF-8 for readline-sync
    readlineSync.setDefaultOptions({ encoding: 'utf8' });
    
    // Clear screen to remove Sharp GLib warnings
    console.clear();
    
    const availableLanguages = await getAvailableLanguages();
    
    const langNames = availableLanguages.map(l => l.name);
    const langValues = availableLanguages.map(l => l.value);
    
    const langIndex = readlineSync.keyInSelect(
        langNames,
        'Select language:',
        {cancel: false}
    );
    
    await loadTranslations(langValues[langIndex]);
}

// Main menu using readline-sync
async function mainMenu() {
    console.clear();
    console.log(chalk.cyan.bold(`
╔══════════════════════════════════════════╗
║      Q GLB Universal Compressor v2.0     ║
║           by Grzegorz Korycki            ║
║                               16/09/2025 ║
╚══════════════════════════════════════════╝
    `));

    const choices = [
        t('menu.singleFile', '[>] Single file'),
        t('menu.batch', '[#] Batch - entire directory'),
        t('menu.settings', '[*] Default settings'),
        t('menu.language', '[L] Language'),
        t('menu.exit', '[X] Exit')
    ];
    const values = ['single', 'batch', 'settings', 'language', 'exit'];
    
    const index = readlineSync.keyInSelect(
        choices,
        t('menu.selectMode', 'Select operation mode:'),
        {cancel: false}
    );
    
    return values[index];
}

// Get optimization options using readline-sync
async function getOptimizationOptions(isBatch = false) {
    const options = {};
    
    // Check for saved settings first
    const savedSettings = await loadSettings();
    if (savedSettings) {
        console.clear();
        console.log(chalk.cyan(t('settings.foundSaved', 'Found saved settings:')));
        console.log(chalk.gray(t('settings.textureFormat', 'Texture format: ') + savedSettings.textureFormat));
        console.log(chalk.gray(t('settings.draco', 'Draco: ') + (savedSettings.useDraco ? t('general.yes', 'Yes') : t('general.no', 'No'))));
        console.log(chalk.gray(t('settings.simplification', 'Simplification: ') + (savedSettings.simplifyMesh ? t('general.yes', 'Yes') : t('general.no', 'No'))));
        console.log(chalk.gray(t('settings.quantization', 'Quantization: ') + (savedSettings.quantize ? t('general.yes', 'Yes') : t('general.no', 'No'))));
        console.log('');
        
        const useSettings = askYesNo(t('settings.use', 'Use these settings?'), false);
        
        if (useSettings) {
            console.log(chalk.green(t('settings.usingSaved', '[OK] Using saved settings')));
            return savedSettings;
        }
    }
    
    // Now ask options using readline-sync
    console.clear();
    console.log(chalk.cyan(t('section.textureOptions', '=== TEXTURE OPTIONS ===')));
    
    // 1. Texture format
    const textureChoices = [
        t('options.jpeg', 'JPEG (lossy, small size)'),
        t('options.png', 'PNG (lossless)'),
        t('options.webp', 'WebP (best compression)'),
        ...(hasKTX2 ? [t('options.ktx2', 'KTX2 (GPU compressed)')] : []),
        t('options.noChange', 'No change')
    ];
    const textureValues = ['jpg', 'png', 'webp', ...(hasKTX2 ? ['ktx2'] : []), 'none'];
    
    const textureIndex = readlineSync.keyInSelect(
        textureChoices, 
        t('options.textureFormat', 'Texture compression format:'),
        {cancel: false}
    );
    options.textureFormat = textureValues[textureIndex];
    
    // 2. Texture quality (if applicable)
    if (options.textureFormat !== 'none' && options.textureFormat !== 'ktx2') {
        const quality = readlineSync.questionInt(
            t('options.textureQuality', 'Texture quality (1-100) [85]: '),
            {min: 1, max: 100, defaultInput: 85}
        );
        options.textureQuality = quality;
    }
    
    // 3. Resize textures
    options.resizeTextures = askYesNo(
        t('options.resizeTextures', 'Reduce texture resolution?'), 
        false
    );
    
    // 4. Max texture size (if resizing)
    if (options.resizeTextures) {
        const sizeChoices = ['4096x4096', '2048x2048', '1024x1024', '512x512'];
        const sizeValues = [4096, 2048, 1024, 512];
        const sizeIndex = readlineSync.keyInSelect(
            sizeChoices, 
            t('options.maxTextureSize', 'Maximum texture size:'),
            {cancel: false}
        );
        options.maxTextureSize = sizeValues[sizeIndex];
    }
    
    console.clear();
    console.log(chalk.cyan(t('section.geometryOptions', '=== GEOMETRY OPTIONS ===')));
    
    // 5. Draco compression
    options.useDraco = askYesNo(
        t('options.useDraco', 'Use Draco compression for geometry? (Windows support: NO, Unity: NO)'),
        false
    );
    
    // 6. Mesh simplification
    options.simplifyMesh = askYesNo(
        t('options.simplifyMesh', 'Reduce vertex count (mesh simplification)?'),
        false
    );
    
    // 7. Simplification ratio (if simplifying)
    if (options.simplifyMesh) {
        const ratio = readlineSync.questionFloat(
            t('options.simplifyRatio', 'Simplification level (0.1-1.0, where 0.5 = 50% vertices) [0.5]: '),
            {min: 0.1, max: 1.0, defaultInput: 0.5}
        );
        options.simplifyRatio = ratio;
    }
    
    // 8. Quantization
    options.quantize = askYesNo(
        t('options.quantize', 'Use quantization? (Windows support: NO, Unity: YES) [WARNING] Object size will change!'),
        false
    );
    
    // 9. Quantization level (if using quantization)
    if (options.quantize) {
        const levelChoices = [
            t('options.quantizeLow', 'Low (32-bit to 12-16 bit)'),
            t('options.quantizeMedium', 'Medium (32-bit to 10-12 bit)'),
            t('options.quantizeHigh', 'High (32-bit to 8-10 bit)')
        ];
        const levelValues = ['low', 'medium', 'high'];
        const levelIndex = readlineSync.keyInSelect(
            levelChoices, 
            t('options.quantizeLevel', 'Quantization level:'),
            {cancel: false}
        );
        options.quantizeLevel = levelValues[levelIndex];
    }
    
    // 10. Save settings (if batch processing)
    if (isBatch) {
        console.clear();
        options.savePreset = askYesNo(
            t('options.saveAsDefault', 'Save these settings as default?'),
            false
        );
    }
    
    return options;
}

// Process single file
async function processSingleFile(inputPath, options, outputPath = null) {
    const spinner = ora(t('processing.file', `Processing: ${path.basename(inputPath)}`)).start();

    try {
        // Create temporary folder
        await fs.mkdir(CONFIG.tempDir, { recursive: true });

        // Load GLB document
        const io = new NodeIO()
            .registerExtensions(ALL_EXTENSIONS)
            .registerDependencies({
                'draco3d.decoder': await draco3d.createDecoderModule(),
                'draco3d.encoder': await draco3d.createEncoderModule()
            });

        const document = await io.read(inputPath);

        // List of transformations
        const transforms = [];

        // 1. Cleaning and deduplication
        transforms.push(
            dedup(), // Default deduplication - safe for size
            prune() // Default pruning - doesn't change size
        );

        // 2. Texture compression
        if (options.textureFormat !== 'none') {
            spinner.text = t('processing.compressingTextures', 'Compressing textures...');
            
            if (options.textureFormat === 'ktx2' && hasKTX2) {
                // KTX2 compression (requires KTX-Software)
                transforms.push(
                    textureCompress({
                        targetFormat: 'ktx2',
                        slots: /^(?!normalTexture).*$/ // All except normal maps
                    })
                );
            } else if (options.textureFormat !== 'ktx2') {
                // Convert to JPG/PNG/WebP using Sharp
                await processTextures(document, options);
            }
        }

        // 3. Resize textures
        if (options.resizeTextures && options.maxTextureSize) {
            await resizeTextures(document, options.maxTextureSize);
        }

        // 4. Mesh simplification
        if (options.simplifyMesh) {
            spinner.text = t('processing.simplifyingMesh', 'Simplifying mesh...');
            // First ensure MeshoptSimplifier is ready
            await MeshoptSimplifier.ready;
            
            transforms.push(
                weld({ 
                    tolerance: 0.0001 // Minimum tolerance to preserve shape
                }), // Merge duplicate vertices
                simplify({ 
                    simplifier: MeshoptSimplifier,
                    ratio: options.simplifyRatio || 0.5,
                    error: 0.001,
                    lockBorder: true // Preserve model edges
                })
            );
        }

        // 5. Quantization (without any scale fixing attempts)
        if (options.quantize) {
            const quantizeLevel = options.quantizeLevel || 'medium';
            spinner.text = t('processing.quantizing', `Quantizing data (${quantizeLevel})...`);
            const quantizeSettings = {...CONFIG.quantizeLevels[quantizeLevel]};
            
            // Always quantize positions with quantization
            transforms.push(quantize(quantizeSettings));
            // No dequantize, no scale fixing - just accept the size change
        }

        // 6. Draco compression
        if (options.useDraco) {
            spinner.text = t('processing.dracoCompression', 'Draco compression...');
            transforms.push(draco({
                ...CONFIG.dracoOptions,
                quantizationVolume: 'scene' // Preserve scene scale, don't normalize to bounding box
            }));
        }

        // Apply all transformations
        spinner.text = t('processing.applyingOptimizations', 'Applying optimizations...');
        for (const transform of transforms) {
            await document.transform(transform);
        }

        // Save file
        if (!outputPath) {
            const dir = path.dirname(inputPath);
            const basename = path.basename(inputPath, '.glb');
            outputPath = path.join(dir, `${basename}${CONFIG.outputSuffix}.glb`);
        }

        spinner.text = t('processing.savingFile', 'Saving file...');
        await io.write(outputPath, document);

        // Clean up temporary folder
        await fs.rm(CONFIG.tempDir, { recursive: true, force: true });

        // Statistics
        const inputStats = await fs.stat(inputPath);
        const outputStats = await fs.stat(outputPath);
        const reduction = ((1 - outputStats.size / inputStats.size) * 100).toFixed(2);

        spinner.succeed(chalk.green(t('processing.success', '[OK] Success! Reduced by ') + reduction + '%'));
        console.log(chalk.gray(t('processing.before', '   Before: ') + formatBytes(inputStats.size)));
        console.log(chalk.gray(t('processing.after', '   After: ') + formatBytes(outputStats.size)));
        console.log(chalk.gray(t('processing.saved', '   Saved: ') + outputPath));

        return true;
    } catch (error) {
        spinner.fail(chalk.red(t('processing.error', '[ERROR] Error: ') + error.message));
        console.error(error);
        return false;
    }
}

// Process textures
async function processTextures(document, options) {
    const textures = document.getRoot().listTextures();
    
    for (const texture of textures) {
        const imageData = texture.getImage();
        if (!imageData) continue;

        const mimeType = texture.getMimeType();
        const isNormalMap = texture.getName()?.toLowerCase().includes('normal');
        
        // Don't compress normal maps to JPEG
        const targetFormat = (isNormalMap && options.textureFormat === 'jpg') 
            ? 'png' 
            : options.textureFormat;

        if (targetFormat === 'jpg' || targetFormat === 'webp') {
            try {
                // Use Sharp for conversion
                let sharpInstance = sharp(imageData);
                
                if (targetFormat === 'jpg') {
                    sharpInstance = sharpInstance.jpeg({ 
                        quality: options.textureQuality || 85,
                        mozjpeg: true // Better compression
                    });
                    texture.setMimeType('image/jpeg');
                } else if (targetFormat === 'webp') {
                    sharpInstance = sharpInstance.webp({ 
                        quality: options.textureQuality || 85,
                        effort: 6
                    });
                    texture.setMimeType('image/webp');
                }

                const newImageData = await sharpInstance.toBuffer();
                texture.setImage(newImageData);
            } catch (err) {
                console.warn(chalk.yellow(t('warning.textureProcessFailed', '[WARNING] Failed to process texture: ') + (texture.getName() || 'unnamed')));
                console.warn(chalk.gray(`Error: ${err.message}`));
                // Keep original texture if processing fails
            }
        }
    }
}

// Resize textures
async function resizeTextures(document, maxSize) {
    const textures = document.getRoot().listTextures();
    
    for (const texture of textures) {
        const imageData = texture.getImage();
        if (!imageData) continue;

        try {
            const metadata = await sharp(imageData).metadata();
            
            if (metadata.width > maxSize || metadata.height > maxSize) {
                const newImageData = await sharp(imageData)
                    .resize(maxSize, maxSize, {
                        fit: 'inside',
                        withoutEnlargement: true
                    })
                    .toBuffer();
                
                texture.setImage(newImageData);
            }
        } catch (err) {
            console.warn(chalk.yellow(t('warning.textureResizeFailed', '[WARNING] Failed to resize texture: ') + (texture.getName() || 'unnamed')));
            console.warn(chalk.gray(`Error: ${err.message}`));
            // Keep original texture if resizing fails
        }
    }
}

// Batch processing
async function processBatch() {
    const directory = readlineSync.question(
        t('batch.enterPath', 'Enter directory path: '),
        {defaultInput: process.cwd()}
    );

    // Validate directory
    try {
        const stat = await fs.stat(directory);
        if (!stat.isDirectory()) {
            console.log(chalk.red(t('batch.notDirectory', 'This is not a directory!')));
            return;
        }
    } catch {
        console.log(chalk.red(t('batch.directoryNotExists', 'Directory does not exist!')));
        return;
    }

    // Fix for Windows - use forward slashes in glob
    const searchPattern = path.join(directory, '**/*.glb').replace(/\\/g, '/');
    console.log(chalk.gray(t('batch.searching', `Searching in: ${searchPattern}`)));
    
    // Search in main directory too, not just subdirectories
    const glbFiles = await glob([
        path.join(directory, '*.glb').replace(/\\/g, '/'),
        path.join(directory, '**/*.glb').replace(/\\/g, '/')
    ]);
    
    if (glbFiles.length === 0) {
        console.log(chalk.yellow(t('batch.noFiles', 'No GLB files found in this directory.')));
        console.log(chalk.gray(t('batch.checked', `Checked: ${directory}`)));
        
        // Debug - show what files are in the directory
        try {
            const files = await fs.readdir(directory);
            const glbInDir = files.filter(f => f.toLowerCase().endsWith('.glb'));
            if (glbInDir.length > 0) {
                console.log(chalk.yellow(t('batch.foundButGlobFailed', `Found GLB files but glob doesn't work: ${glbInDir.join(', ')}`)));
                console.log(chalk.yellow(t('batch.tryingAlternative', 'Trying alternative method...')));
                
                // Alternative method
                const manualGlbFiles = [];
                for (const file of glbInDir) {
                    manualGlbFiles.push(path.join(directory, file));
                }
                
                if (manualGlbFiles.length > 0) {
                    console.log(chalk.green(t('batch.foundAlternative', `Found ${manualGlbFiles.length} GLB files (alternative method).`)));
                    return processBatchWithFiles(manualGlbFiles, directory);
                }
            }
        } catch (e) {
            console.error(chalk.red(t('batch.readError', 'Error reading directory:'), e));
        }
        
        return;
    }

    console.log(chalk.cyan(t('batch.found', `Found ${glbFiles.length} GLB files.`)));
    
    return processBatchWithFiles(glbFiles, directory);
}

// Common batch processing function
async function processBatchWithFiles(glbFiles, directory) {
    const options = await getOptimizationOptions(true);
    
    // Save settings if user wants
    if (options.savePreset) {
        await saveSettings(options);
        console.log(chalk.green(t('settings.saved', '[OK] Settings saved!')));
    }
    
    const outputDirChoices = [
        t('batch.sameDirectory', 'In the same directory (with suffix)'),
        t('batch.newDirectory', 'In a new directory')
    ];
    const outputDirIndex = readlineSync.keyInSelect(
        outputDirChoices,
        t('batch.whereSave', 'Where to save processed files?'),
        {cancel: false}
    );
    
    let outputDirectory = directory;
    if (outputDirIndex === 1) {
        const newDir = readlineSync.question(
            t('batch.newDirectoryName', 'New directory name: '),
            {defaultInput: path.join(directory, 'optimized')}
        );
        outputDirectory = newDir;
        await fs.mkdir(outputDirectory, { recursive: true });
    }

    console.log(chalk.cyan(t('batch.starting', '\n[>>>] Starting batch processing...\n')));

    let successful = 0;
    let failed = 0;
    const totalFiles = glbFiles.length;

    for (let i = 0; i < glbFiles.length; i++) {
        const file = glbFiles[i];
        const currentFileNum = i + 1;
        const progressPercent = ((currentFileNum / totalFiles) * 100).toFixed(1);
        
        console.log(chalk.blue('─'.repeat(60)));
        console.log(chalk.blue(`[${currentFileNum}/${totalFiles}] ${t('batch.progress', 'Progress:')} ${progressPercent}%`));
        console.log(chalk.blue('─'.repeat(60)));
        
        let outputPath = null;
        
        if (outputDirIndex === 1) {
            const relativePath = path.relative(directory, file);
            outputPath = path.join(outputDirectory, relativePath);
            await fs.mkdir(path.dirname(outputPath), { recursive: true });
        }

        const success = await processSingleFile(file, options, outputPath);
        
        if (success) {
            successful++;
        } else {
            failed++;
        }
    }

    console.log(chalk.cyan(t('batch.summary', '\n[=] Summary:')));
    console.log(chalk.green(t('batch.successful', `   [OK] Success: ${successful}`)));
    if (failed > 0) {
        console.log(chalk.red(t('batch.failed', `   [FAIL] Failed: ${failed}`)));
    }
}

// Format file size
function formatBytes(bytes) {
    if (bytes === 0) return '0 Bytes';
    const k = 1024;
    const sizes = ['Bytes', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
}

// Main function
async function main() {
    // Load default language or let user select
    await selectLanguage();
    
    while (true) {
        const mode = await mainMenu();

        switch (mode) {
            case 'single':
                const filePath = readlineSync.question(
                    t('single.enterPath', 'Enter GLB file path: ')
                );
                
                // Validate file
                try {
                    const stat = await fs.stat(filePath);
                    if (!stat.isFile() || !filePath.endsWith('.glb')) {
                        console.log(chalk.red(t('single.notGLB', 'This is not a GLB file!')));
                        await new Promise(resolve => setTimeout(resolve, 2000));
                        continue;
                    }
                } catch {
                    console.log(chalk.red(t('single.fileNotExists', 'File does not exist!')));
                    await new Promise(resolve => setTimeout(resolve, 2000));
                    continue;
                }

                const options = await getOptimizationOptions();
                await processSingleFile(filePath, options);
                
                const continueWork = askYesNo(
                    t('general.continue', 'Do you want to continue?'),
                    true
                );

                if (!continueWork) {
                    console.log(chalk.cyan(t('general.goodbye', 'Goodbye!')));
                    process.exit(0);
                }
                break;

            case 'batch':
                await processBatch();
                
                const continueBatch = askYesNo(
                    t('general.continue', 'Do you want to continue?'),
                    true
                );

                if (!continueBatch) {
                    console.log(chalk.cyan(t('general.goodbye', 'Goodbye!')));
                    process.exit(0);
                }
                break;

            case 'settings':
                const savedSettings = await loadSettings();
                if (savedSettings) {
                    console.log(chalk.cyan(t('settings.current', '[i] Saved settings:')));
                    console.log(chalk.gray(t('settings.textureFormat', 'Texture format: ') + savedSettings.textureFormat));
                    if (savedSettings.textureQuality) {
                        console.log(chalk.gray(t('settings.textureQualityValue', 'Texture quality: ') + savedSettings.textureQuality + '%'));
                    }
                    console.log(chalk.gray(t('settings.resizeTexturesValue', 'Resize textures: ') + (savedSettings.resizeTextures ? `${t('general.yes', 'Yes')} (${savedSettings.maxTextureSize}px)` : t('general.no', 'No'))));
                    console.log(chalk.gray(t('settings.draco', 'Draco: ') + (savedSettings.useDraco ? t('general.yes', 'Yes') : t('general.no', 'No'))));
                    console.log(chalk.gray(t('settings.simplification', 'Simplification: ') + (savedSettings.simplifyMesh ? `${t('general.yes', 'Yes')} (${savedSettings.simplifyRatio * 100}%)` : t('general.no', 'No'))));
                    console.log(chalk.gray(t('settings.quantization', 'Quantization: ') + (savedSettings.quantize ? `${t('general.yes', 'Yes')} (${savedSettings.quantizeLevel || 'medium'})` : t('general.no', 'No'))));
                    
                    const actionChoices = [
                        t('settings.change', 'Change settings'),
                        t('settings.delete', 'Delete settings'),
                        t('settings.back', 'Back')
                    ];
                    const actionIndex = readlineSync.keyInSelect(
                        actionChoices,
                        t('settings.whatToDo', 'What do you want to do?'),
                        {cancel: false}
                    );
                    
                    if (actionIndex === 0) {
                        const newSettings = await getOptimizationOptions(false);
                        await saveSettings(newSettings);
                        console.log(chalk.green(t('settings.updated', '[OK] Settings updated!')));
                    } else if (actionIndex === 1) {
                        await fs.unlink(CONFIG.settingsFile).catch(() => {});
                        console.log(chalk.green(t('settings.deleted', '[OK] Settings deleted!')));
                    }
                } else {
                    console.log(chalk.yellow(t('settings.noSaved', 'No saved settings.')));
                    const createNew = askYesNo(
                        t('settings.createNew', 'Do you want to create new default settings?'),
                        true
                    );
                    
                    if (createNew) {
                        const newSettings = await getOptimizationOptions(false);
                        await saveSettings(newSettings);
                        console.log(chalk.green(t('settings.saved', '[OK] Settings saved!')));
                    }
                }
                await new Promise(resolve => setTimeout(resolve, 2000));
                break;

            case 'language':
                await selectLanguage();
                break;

            case 'exit':
                console.log(chalk.cyan(t('general.goodbye', 'Goodbye!')));
                process.exit(0);

            default:
                break;
        }
    }
}

// Error handling
process.on('uncaughtException', (error) => {
    console.error(chalk.red('Unhandled error:'), error);
    process.exit(1);
});

process.on('unhandledRejection', (error) => {
    console.error(chalk.red('Unhandled promise:'), error);
    process.exit(1);
});

// Run the program
main().catch(console.error);