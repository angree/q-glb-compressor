Q-GLB Universal Compressor
An interactive Node.js text-based tool for compressing and optimizing GLB (GL Transmission Format Binary) files. Features a menu-driven interface for single file and batch processing with texture compression (JPEG, PNG, WebP, KTX2), mesh simplification, quantization, and Draco compression. Supports 27 languages (English + 26 others) with translations stored in the locales directory.
Features

Optimize single GLB files or entire directories through an interactive text menu.
Compress textures to JPEG, PNG, WebP, or KTX2 formats.
Apply mesh simplification and Draco compression.
Support quantization for reduced file size (with potential object scaling).
Multilingual interface with support for 27 languages (English + 26 others).
Save and load optimization settings for batch processing.

Prerequisites

Node.js: Version 18.0.0 or higher.
KTX-Software: Required for KTX2 compression (optional). Install from KhronosGroup/KTX-Software.
A system with UTF-8 support (Windows users may need to ensure proper Unicode font rendering).

Installation

Clone the repository:git clone https://github.com/your-username/q-glb-universal-compressor.git
cd q-glb-universal-compressor


Install dependencies:npm install


(Optional) Install KTX-Software for KTX2 compression:
Follow instructions at KhronosGroup/KTX-Software.
Ensure toktx is available in your system PATH.



Usage
Run the tool using:
npm start

or
node index.js

Main Menu
The tool presents an interactive text menu:

[>] Single file: Process a single GLB file.
[#] Batch - entire directory: Process all GLB files in a directory.
[*] Default settings: Configure and save default optimization settings.
[L] Language: Change the interface language (supports 27 languages).
[X] Exit: Close the application.

Example: Single File Processing

Select "Single file" from the menu.
Enter the path to a GLB file (e.g., ./models/example.glb).
Choose optimization options (texture format, Draco, etc.) through interactive prompts.
The optimized file will be saved with _optimized suffix (e.g., example_optimized.glb).

Example: Batch Processing

Select "Batch - entire directory".
Enter the directory path containing GLB files.
Choose optimization options via the menu.
Choose to save files in the same directory (with _optimized suffix) or a new directory.
View the processing summary with success/failure counts.

Supported Languages
The tool supports 27 languages, stored in the locales directory:

English (en), Arabic (ar), Bengali (bn), Czech (cs), Hindi (hi), Hungarian (hu), Japanese (ja), Korean (ko), Malay (ms), Dutch (nl), Russian (ru), Slovak (sk), Swahili (sw), Tamil (ta), Thai (th), Turkish (tr), Ukrainian (uk), Urdu (ur), Vietnamese (vi), Simplified Chinese (zh-Hans), Traditional Chinese (zh-Hant), Italian (it), Portuguese (pt), Spanish (es), French (fr), German (de), Polish (pl).

Non-Latin script languages include a language.asciiName field for compatibility with systems that don't render Unicode correctly.
Configuration

Settings File: Saved as .q-glb_converter_settings.json in the working directory.
Temporary Directory: .q-glb_converter_temp is used during processing and automatically cleaned up.
Output Suffix: Optimized files are saved with _optimized suffix by default.

Troubleshooting

Unicode Display Issues: On Windows, use Windows Terminal or VS Code for better Unicode support. Non-Latin languages (e.g., Arabic, Hindi) may not display correctly in older consoles.
KTX2 Compression: Requires KTX-Software. If not installed, the KTX2 option is disabled.
Errors: Check the console for detailed error messages. Common issues include invalid GLB files or missing dependencies.

Contributing
Contributions are welcome! Please:

Fork the repository.
Create a feature branch (git checkout -b feature/your-feature).
Commit changes (git commit -m 'Add your feature').
Push to the branch (git push origin feature/your-feature).
Open a pull request.

License
This project is licensed under the MIT License. See the LICENSE file for details.