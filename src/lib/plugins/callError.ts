/** Its message goes back to the plugin. */
export class PluginCallError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PluginCallError";
  }
}
