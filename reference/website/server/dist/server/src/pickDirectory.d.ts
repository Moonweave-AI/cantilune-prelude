/**
 * Native folder dialog for the local website harness.
 * The browser cannot yield a real filesystem path; the Node bridge can.
 * Windows uses IFileOpenDialog (Vista+ "Select Workspace Directory"), matching
 * the DeepSeek Harness host picker rather than FolderBrowserDialog.
 */
export declare function pickDirectory(_initial?: string): Promise<string | undefined>;
//# sourceMappingURL=pickDirectory.d.ts.map