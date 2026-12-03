// The app's entry: Expo Router renders the screens, and the night shift's headless task is registered for
// NightService and the WorkManager worker (Q69), with bots' wakes next to it (#99). Registering a task renders
// nothing; it runs only when the native side starts it.
import "expo-router/entry";
import { AppRegistry } from "react-native";
import { nightHeadlessTask } from "./src/night-task";
import { botsWakeHeadlessTask } from "./src/bots-wake-task";

AppRegistry.registerHeadlessTask("HermitNightShift", () => nightHeadlessTask);
// #99: bots' wakes (hermit-bots-wake), booted by BotsWakeWorker.
AppRegistry.registerHeadlessTask("HermitBotsWake", () => botsWakeHeadlessTask);
