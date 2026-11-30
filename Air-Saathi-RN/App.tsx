import { useEffect, useRef, useState } from "react";
import { Animated, Easing, GestureResponderEvent, Platform, Pressable, SafeAreaView, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { StatusBar } from "expo-status-bar";
import * as Haptics from "expo-haptics";
import * as Speech from "expo-speech";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Location from "expo-location";
import { BlurView } from "expo-blur";
import { LinearGradient } from "expo-linear-gradient";
import { Compass, Headphones, Map as MapIcon, MessageCircle, Mic, Settings, Waves } from "lucide-react-native";
import {
  ExpoSpeechRecognitionModule,
  useSpeechRecognitionEvent,
} from "expo-speech-recognition";
import { GestureManager } from "./src/GestureManager";
import type { SpatialGesture } from "./src/GestureDetector";
import { isSpatialGestureAllowed } from "./src/GesturePolicy";
import { MapPanel } from "./src/MapPanel";
import type { GeoPoint, ShopAgent } from "./src/MapTypes";
import { fetchNearbyShops } from "./src/backend";

const EMPTY_SHOP: ShopAgent = {
  id: "",
  name: "No shop selected",
  address: "Connect to the Air Saathi backend to discover shops.",
  color: "#e5e5ea",
  icon: "🏪",
  latitude: 0,
  longitude: 0,
};

const DEVELOPMENT_DEMO_SHOPS: ShopAgent[] = [
  { id: "sai-kirana", name: "Sai Kirana", address: "Lane 4, Shivajinagar, Pune", color: "#b5f36d", icon: "🥬", latitude: 18.521, longitude: 73.857 },
  { id: "fresh-mart", name: "Fresh Mart", address: "FC Road, Deccan Gymkhana, Pune", color: "#78e6d0", icon: "🥑", latitude: 18.5235, longitude: 73.8595 },
  { id: "gupta-general-store", name: "Gupta General Store", address: "MG Road, Camp, Pune", color: "#ffb36b", icon: "🛍️", latitude: 18.528, longitude: 73.864 },
  { id: "tanishka-cakes-cafe", name: "Tanishka Cakes & Cafe", address: "Pune", color: "#ff7f9d", icon: "☕", latitude: 18.4525299, longitude: 73.8793442 },
  { id: "amul-ice-cream-parlour", name: "Amul Ice Cream Parlour", address: "Bibwewadi-Kondhwa Road, Pune", color: "#a99bff", icon: "🍦", latitude: 18.4530148, longitude: 73.879137 },
];

function isShopAgent(value: unknown): value is ShopAgent {
  if (!value || typeof value !== "object") return false;
  const shop = value as Record<string, unknown>;
  return (
    typeof shop.id === "string" &&
    typeof shop.name === "string" &&
    shop.name.trim().length > 0 &&
    typeof shop.address === "string" &&
    typeof shop.color === "string" &&
    /^#[0-9a-f]{6}$/i.test(shop.color) &&
    typeof shop.icon === "string" &&
    ["🥬", "🥑", "🛍️", "🍰", "🍦", "☕", "🏪"].includes(shop.icon) &&
    typeof shop.latitude === "number" &&
    Number.isFinite(shop.latitude) &&
    shop.latitude >= -90 &&
    shop.latitude <= 90 &&
    typeof shop.longitude === "number" &&
    Number.isFinite(shop.longitude) &&
    shop.longitude >= -180 &&
    shop.longitude <= 180
  );
}

export default function App() {
  type Screen = "radar" | "map" | "conversation" | "gestures" | "settings";
  const navScreens: Screen[] = ["radar", "map", "conversation", "settings"];
  const [screen, setScreen] = useState<Screen>("radar");
  const [status, setStatus] = useState("Connect AirPods and enable motion.");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [shops, setShops] = useState<ShopAgent[]>([]);
  const [userLocation, setUserLocation] = useState<GeoPoint | null>(null);
  const [draftLocation, setDraftLocation] = useState<GeoPoint | null>(null);
  const [placingShop, setPlacingShop] = useState(false);
  const [newShopName, setNewShopName] = useState("");
  const [newShopCategory, setNewShopCategory] = useState("Grocery");
  const [listening, setListening] = useState(false);
  const [phoneMotionEnabled, setPhoneMotionEnabled] = useState(false);
  const [transcript, setTranscript] = useState("");
  const [reply, setReply] = useState("Turn left or right to select an agent.");
  const [navWidth, setNavWidth] = useState(0);
  const latestGestureHandlerRef = useRef<
    (gesture: SpatialGesture, confidence: number) => void
  >(() => undefined);
  const activeGestureHandlerRef = useRef<
    (gesture: SpatialGesture, confidence: number) => void
  >(() => undefined);
  const activeStatusHandlerRef = useRef<(message: string) => void>(() => undefined);
  const activePhoneMotionStateHandlerRef = useRef<(active: boolean) => void>(() => undefined);
  const swipeStartRef = useRef<{ x: number; y: number } | null>(null);
  const gestureManagerRef = useRef<GestureManager | null>(null);
  if (!gestureManagerRef.current) {
    gestureManagerRef.current = new GestureManager(
      (gesture) => activeGestureHandlerRef.current(gesture),
      (message) => activeStatusHandlerRef.current(message),
      (active) => activePhoneMotionStateHandlerRef.current(active),
    );
  }
  const gestureManager = gestureManagerRef.current;
  const selectedIndexRef = useRef(0);
  const listeningRef = useRef(false);
  const browserRecognitionRef = useRef<any>(null);
  const navPosition = useRef(new Animated.Value(0)).current;
  const navSquash = useRef(new Animated.Value(1)).current;
  const shopsRef = useRef(shops);
  const backendShopIdsRef = useRef(new Set<string>());

  useEffect(() => {
    let active = true;
    const loadShops = async () => {
      let backendShops: ShopAgent[] = [];
      let localStatus = "";
      let lastKnownLocation: GeoPoint | null = null;
      try {
        const permission = await Location.getForegroundPermissionsAsync();
        if (permission.granted) {
          const position = await Location.getLastKnownPositionAsync();
          if (position) {
            lastKnownLocation = {
              latitude: position.coords.latitude,
              longitude: position.coords.longitude,
            };
          }
        }
      } catch (error) {
        localStatus = `Could not read the last known location: ${String(error)}`;
      }

      try {
        if (lastKnownLocation) {
          backendShops = await fetchNearbyShops(lastKnownLocation);
          setUserLocation(lastKnownLocation);
        } else if (__DEV__) {
          backendShops = DEVELOPMENT_DEMO_SHOPS;
          localStatus = "Allow location and use Locate me for verified nearby shops. Showing development-only demo shops.";
        } else {
          localStatus = "Use Locate me to discover verified nearby shops.";
        }
        backendShopIdsRef.current = new Set(backendShops.map((shop) => shop.id));
      } catch (error) {
        localStatus = `Could not load shared shop directory: ${String(error)}`;
        if (__DEV__) {
          backendShops = DEVELOPMENT_DEMO_SHOPS;
          backendShopIdsRef.current = new Set(backendShops.map((shop) => shop.id));
          localStatus += " Showing development-only demo shops.";
        }
      }

      let customShops: ShopAgent[] = [];
      try {
        const saved = await AsyncStorage.getItem("air-saathi-custom-shops");
        if (saved) {
          const parsed: unknown = JSON.parse(saved);
          if (!Array.isArray(parsed)) {
            localStatus = "Saved local shop data has an unexpected format and was ignored.";
          } else if (__DEV__) {
            customShops = parsed
              .filter(isShopAgent)
              .filter((shop) => !backendShopIdsRef.current.has(shop.id));
            if (customShops.length !== parsed.length && !localStatus) {
              localStatus = "Some invalid or duplicate local shop pins were ignored.";
            }
          }
        }
      } catch (error) {
        localStatus = `Could not load locally saved shop pins: ${String(error)}`;
      }

      if (!active) return;
      const loadedShops = [...backendShops, ...customShops];
      setShops(loadedShops);
      shopsRef.current = loadedShops;
      setStatus(
        localStatus ||
          `Loaded ${backendShops.length} shops from the Air Saathi backend. Backend entries may still be demo data.`,
      );
    };
    void loadShops();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    selectedIndexRef.current = selectedIndex;
  }, [selectedIndex]);

  useEffect(() => {
    shopsRef.current = shops;
  }, [shops]);

  useEffect(() => {
    listeningRef.current = listening;
  }, [listening]);

  useEffect(() => {
    const positionAnimation = Animated.spring(navPosition, {
      toValue: Math.max(0, navScreens.indexOf(screen)),
      stiffness: 260,
      damping: 22,
      mass: 0.72,
      useNativeDriver: Platform.OS !== "web",
    });
    const squashAnimation = Animated.sequence([
      Animated.timing(navSquash, {
        toValue: 1.14,
        duration: 110,
        easing: Easing.out(Easing.quad),
        useNativeDriver: Platform.OS !== "web",
      }),
      Animated.spring(navSquash, {
        toValue: 1,
        stiffness: 340,
        damping: 15,
        mass: 0.55,
        useNativeDriver: Platform.OS !== "web",
      }),
    ]);

    Animated.parallel([positionAnimation, squashAnimation]).start();
  }, [navPosition, navSquash, screen]);


  useSpeechRecognitionEvent("result", (event) => {
    const text = event.results[0]?.transcript;
    if (text) setTranscript(text);
  });
  useSpeechRecognitionEvent("end", () => setListening(false));
  useSpeechRecognitionEvent("error", (event) => {
    setListening(false);
    setStatus(`Speech error: ${event.error}`);
  });

  const handleGesture = async (gesture: SpatialGesture, confidence: number) => {
    if (!isSpatialGestureAllowed(gesture, screen, listeningRef.current)) {
      if (gesture === "turn-left" || gesture === "turn-right") {
        setStatus("Head turns select agents on Explore and Map.");
      } else if (gesture === "nod") {
        setStatus("Nod to start a conversation from Explore or Map.");
      }
      return;
    }
    setStatus(`${gesture.replace("-", " ")} detected (${Math.round(confidence * 100)}% confidence).`);
    if (screen === "gestures") return;

    if (gesture === "turn-left") {
      const currentShops = shopsRef.current;
      if (currentShops.length === 0) {
        setStatus("No shops are available. Check the backend connection.");
        return;
      }
      const next = (selectedIndexRef.current - 1 + currentShops.length) % currentShops.length;
      selectedIndexRef.current = next;
      setSelectedIndex(next);
      setReply(`${currentShops[next].name} is selected. Nod to start talking.`);
      await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    } else if (gesture === "turn-right") {
      const currentShops = shopsRef.current;
      if (currentShops.length === 0) {
        setStatus("No shops are available. Check the backend connection.");
        return;
      }
      const next = (selectedIndexRef.current + 1) % currentShops.length;
      selectedIndexRef.current = next;
      setSelectedIndex(next);
      setReply(`${currentShops[next].name} is selected. Nod to start talking.`);
      await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    } else if (gesture === "nod") {
      setScreen("conversation");
      await startListening();
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } else {
      if (listeningRef.current && Platform.OS === "web") {
        browserRecognitionRef.current?.stop();
      } else if (listeningRef.current) {
        ExpoSpeechRecognitionModule.abort();
      }
      setListening(false);
      setStatus("Conversation stopped.");
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
    }
  };
  latestGestureHandlerRef.current = handleGesture;

  const startListening = async () => {
    if (Platform.OS === "web") {
      const browserWindow = window as any;
      const Recognition = browserWindow.SpeechRecognition || browserWindow.webkitSpeechRecognition;
      if (!Recognition) {
        setStatus("Browser speech recognition is unavailable. Use Chrome or Edge.");
        return;
      }
      const recognition = new Recognition();
      recognition.lang = "en-IN";
      recognition.interimResults = true;
      recognition.continuous = false;
      recognition.onstart = () => {
        setListening(true);
        setScreen("conversation");
        setStatus(`Talking to ${shopsRef.current[selectedIndexRef.current]?.name ?? "nearby shop"}`);
      };
      recognition.onresult = (event: any) => {
        const text = event.results[0]?.[0]?.transcript;
        if (text) setTranscript(text);
      };
      recognition.onend = () => setListening(false);
      recognition.onerror = (event: any) => {
        setListening(false);
        setStatus(`Speech error: ${event.error}`);
      };
      browserRecognitionRef.current = recognition;
      recognition.start();
      return;
    }
    const permission = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
    if (!permission.granted) {
      setStatus("Microphone and speech recognition permission denied.");
      return;
    }

    setListening(true);
    setScreen("conversation");
    setStatus(`Talking to ${shopsRef.current[selectedIndexRef.current]?.name ?? "nearby shop"}`);
    ExpoSpeechRecognitionModule.start({
      lang: "en-IN",
      interimResults: true,
      continuous: false,
      contextualStrings: shopsRef.current.map((shop) => shop.name),
    });
  };

  useEffect(() => {
    activeGestureHandlerRef.current = (gesture, confidence) =>
      latestGestureHandlerRef.current(gesture, confidence);
    activeStatusHandlerRef.current = setStatus;
    activePhoneMotionStateHandlerRef.current = setPhoneMotionEnabled;
    void gestureManager.startPlatformMotion();
    return () => {
      activeGestureHandlerRef.current = () => undefined;
      activeStatusHandlerRef.current = () => undefined;
      activePhoneMotionStateHandlerRef.current = () => undefined;
      void gestureManager.stop();
    };
  }, [gestureManager]);

  const enablePhoneMotion = async () => {
    if (phoneMotionEnabled) {
      await gestureManager.stopPhoneMotion();
      setStatus("Phone motion stopped.");
      return;
    }
    await gestureManager.startPhoneMotion();
  };

  const onGestureTouchStart = (event: GestureResponderEvent) => {
    if (screen !== "radar") {
      swipeStartRef.current = null;
      return;
    }
    swipeStartRef.current = {
      x: event.nativeEvent.pageX,
      y: event.nativeEvent.pageY,
    };
  };

  const onGestureTouchEnd = (event: GestureResponderEvent) => {
    const start = swipeStartRef.current;
    swipeStartRef.current = null;
    if (!start || screen !== "radar") return;
    const deltaX = event.nativeEvent.pageX - start.x;
    const deltaY = event.nativeEvent.pageY - start.y;
    if (Math.abs(deltaX) < 70 || Math.abs(deltaY) > 48) return;
    void latestGestureHandlerRef.current(deltaX > 0 ? "turn-left" : "turn-right");
  };

  const useMyLocation = async () => {
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (!permission.granted) {
        setStatus("Location permission denied. Allow location access to use your current position.");
        return;
      }

      const position = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      });
      const point = {
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
      };
      setUserLocation(point);
      if (placingShop) setDraftLocation(point);
      let backendShops: ShopAgent[];
      try {
        backendShops = await fetchNearbyShops(point);
      } catch (error) {
        setStatus(`Your location is shown, but nearby shops could not refresh: ${String(error)}`);
        return;
      }
      const localShops = shopsRef.current.filter(
        (shop) => !backendShopIdsRef.current.has(shop.id),
      );
      backendShopIdsRef.current = new Set(backendShops.map((shop) => shop.id));
      const updatedShops = [...backendShops, ...localShops];
      setShops(updatedShops);
      shopsRef.current = updatedShops;
      setSelectedIndex(0);
      selectedIndexRef.current = 0;
      setStatus(`Loaded ${backendShops.length} nearby shops from the Air Saathi backend.`);
    } catch (error) {
      setStatus(`Could not get your location: ${String(error)}`);
    }
  };

  const saveShopPin = async () => {
    if (!__DEV__) {
      setStatus("Shop submission is disabled until merchant ownership and location moderation are connected.");
      return;
    }

    const name = newShopName.trim();
    const category = newShopCategory.trim();
    if (!name) {
      setStatus("Enter your shop name before saving the pin.");
      return;
    }
    if (!category) {
      setStatus("Enter a shop category before saving the pin.");
      return;
    }
    if (!draftLocation) {
      setStatus("Choose a shop location on the map or use your current location.");
      return;
    }

    const newShop: ShopAgent = {
      id: `shop-${Date.now()}`,
      name,
      address: category,
      color: "#78e6d0",
      icon: category.toLowerCase().includes("cafe") ? "☕" : "🏪",
      ...draftLocation,
    };
    const customShops = [...shopsRef.current.filter((item) => !backendShopIdsRef.current.has(item.id)), newShop];
    try {
      await AsyncStorage.setItem("air-saathi-custom-shops", JSON.stringify(customShops));
      const backendShops = shopsRef.current.filter((item) => backendShopIdsRef.current.has(item.id));
      const updatedShops = [...backendShops, ...customShops];
      setShops(updatedShops);
      shopsRef.current = updatedShops;
      const nextIndex = updatedShops.findIndex((item) => item.id === newShop.id);
      selectedIndexRef.current = nextIndex;
      setSelectedIndex(nextIndex);
      setPlacingShop(false);
      setNewShopName("");
      setNewShopCategory("Grocery");
      setStatus(`${newShop.name} was saved on this device and added to the map.`);
    } catch (error) {
      setStatus(`Could not save your shop pin: ${String(error)}`);
    }
  };

  const speakReply = () => {
    const text = transcript
      ? `I heard ${transcript}. The selected shop is ${shops[selectedIndex]?.name ?? "nearby shop"}.`
      : `The selected shop is ${shops[selectedIndex]?.name ?? "nearby shop"}.`;
    setReply(text);
    Speech.speak(text, { language: "en-IN", pitch: 1, rate: 0.95 });
  };

  const shop = shops[selectedIndex] ?? shops[0] ?? EMPTY_SHOP;
  const mapPanel = (
    <MapPanel
      shops={shops}
      selectedShopId={shop.id}
      userLocation={userLocation}
      draftLocation={draftLocation}
      pickMode={placingShop}
      onSelectShop={(shopId) => {
        const index = shops.findIndex((item) => item.id === shopId);
        if (index >= 0) {
          selectedIndexRef.current = index;
          setSelectedIndex(index);
        }
      }}
      onPickLocation={(point) => {
        setDraftLocation(point);
        setStatus(`Shop pin set at ${point.latitude.toFixed(5)}, ${point.longitude.toFixed(5)}.`);
      }}
    />
  );

  return (
    <SafeAreaView style={styles.safe}>
      <StatusBar style="dark" />
      <View style={styles.background}>
        <ScrollView
          contentContainerStyle={styles.container}
          showsVerticalScrollIndicator={false}
          onTouchStart={onGestureTouchStart}
          onTouchEnd={onGestureTouchEnd}
        >
          <View style={styles.topBar}>
            <View style={styles.brandMark}><Waves size={18} color="#101426" strokeWidth={2.8} /></View>
            <View style={styles.brandTextWrap}>
              <Text style={styles.brand}>AIR SAATHI</Text>
              <Text style={styles.brandSub}>SPATIAL COMMERCE</Text>
            </View>
            <Pressable style={styles.headphoneButton} onPress={() => setScreen("gestures")} accessibilityLabel="Open gesture settings">
              <Headphones size={19} color="#222" />
            </Pressable>
          </View>

          {screen === "map" ? (
            <View style={styles.mapHero}>
              <View style={styles.mapHeroCopy}>
                <Text style={styles.eyebrow}>NEIGHBORHOOD SIGNAL</Text>
                <Text style={styles.mapHeroTitle}>Find your <Text style={styles.titleAccent}>people.</Text></Text>
                <Text style={styles.subtitle}>Explore shop agents or drop a pin for your own place.</Text>
              </View>
              <View style={styles.mapCountPill}>
                <Text style={styles.mapCountNumber}>{shops.length}</Text>
                <Text style={styles.mapCountLabel}>AGENTS</Text>
              </View>
            </View>
          ) : (
            <View style={styles.heroRow}>
              <View style={styles.heroCopy}>
                <Text style={styles.eyebrow}>YOUR WORLD, IN VOICE</Text>
                <Text style={styles.title}>Who’s around<Text style={styles.titleAccent}> you?</Text></Text>
                <Text style={styles.subtitle}>Explore geo-tagged shops and local agents.</Text>
              </View>
              <View style={styles.livePill}>
                <View style={[styles.liveDot, listening && styles.liveDotActive]} />
                <Text style={styles.liveText}>{listening ? "LISTENING" : "LIVE"}</Text>
              </View>
            </View>
          )}

          {screen === "radar" && (
            <>
              <Pressable style={styles.mapPreview} onPress={() => setScreen("map")} accessibilityRole="button">
                <View style={styles.previewGrid}>
                  <View style={styles.previewRoadHorizontal} />
                  <View style={styles.previewRoadVertical} />
                  <View style={[styles.previewBlock, styles.previewBlockOne]} />
                  <View style={[styles.previewBlock, styles.previewBlockTwo]} />
                  <View style={[styles.previewBlock, styles.previewBlockThree]} />
                  <View style={styles.previewOrbit}><View style={styles.previewYou} /></View>
                  {shops.slice(0, 4).map((item, index) => (
                    <View
                      key={item.id}
                      style={[
                        styles.previewAgent,
                        { backgroundColor: item.color, left: `${18 + index * 19}%`, top: index % 2 ? "20%" : "58%" },
                      ]}
                    >
                      <Text style={styles.previewAgentEmoji}>{item.icon}</Text>
                    </View>
                  ))}
                </View>
                <View style={styles.previewOverlay}>
                  <View style={styles.previewCopy}>
                    <Text style={styles.previewEyebrow}>LIVE MAP · {shops.length} AGENTS</Text>
                    <Text style={styles.previewTitle}>Your neighborhood, tuned in.</Text>
                  </View>
                  <View style={styles.previewArrow}><MapIcon size={18} color="#171717" /></View>
                </View>
              </Pressable>
              <View style={styles.exploreHeading}>
                <View>
                  <Text style={styles.mapSectionTitle}>Agent lineup</Text>
                  <Text style={styles.mapSectionSubtitle}>Choose a place to tune into</Text>
                </View>
                <Pressable style={styles.textLink} onPress={() => setScreen("map")}>
                  <Text style={styles.textLinkLabel}>OPEN MAP</Text>
                </Pressable>
              </View>
              <View style={styles.agentList}>
                {shops.map((item, index) => {
                  const active = item.id === shop.id;
                  return (
                    <Pressable
                      key={item.id}
                      style={[styles.agentListItem, active && styles.agentListItemActive]}
                      onPress={() => {
                        selectedIndexRef.current = index;
                        setSelectedIndex(index);
                      }}
                    >
                      <View style={[styles.agentListIcon, { backgroundColor: item.color }]}>
                        <Text style={styles.agentListEmoji}>{item.icon}</Text>
                      </View>
                      <View style={styles.agentListCopy}>
                        <Text style={styles.agentListName}>{item.name}</Text>
                        <Text style={styles.agentListCategory}>{item.address}</Text>
                      </View>
                      <Text style={styles.agentListAction}>{active ? "TUNED" : "SELECT"}</Text>
                    </Pressable>
                  );
                })}
              </View>
              <View style={styles.mapDataNote}>
                <Text style={styles.mapDataNoteText}>
                  Backend shops may still be demo data. Verified locations, merchant ownership, and moderation are not implemented.
                </Text>
              </View>
            </>
          )}

          {screen === "map" && (
            <>
              <View style={styles.mapToolbar}>
                <View style={styles.mapToolbarLabel}>
                  <View style={styles.mapLiveDot} />
                  <Text style={styles.mapToolbarText}>{userLocation ? "CURRENT LOCATION · APPROVED SHOPS" : "LOCATION REQUIRED · APPROVED SHOPS ONLY"}</Text>
                </View>
                <Pressable style={styles.locationButton} onPress={() => void useMyLocation()}>
                  <Compass size={15} color="#1e252b" />
                  <Text style={styles.locationButtonText}>Locate me</Text>
                </Pressable>
              </View>
              {mapPanel}
              <View style={styles.mapActions}>
                <View style={styles.mapActionCopy}>
                  <Text style={styles.shopActionsTitle}>Your shop deserves a spot.</Text>
                  <Text style={styles.mapActionCaption}>Create a geo-tagged agent for your place.</Text>
                </View>
                <Pressable
                  style={[styles.pinShopButton, placingShop && styles.pinShopButtonActive]}
                  onPress={() => {
                    setPlacingShop((current) => !current);
                    setDraftLocation(null);
                    setStatus(placingShop ? "Shop pin placement cancelled." : "Tap the map to place your shop.");
                  }}
                >
                  <Text style={[styles.pinShopButtonText, placingShop && styles.pinShopButtonTextActive]}>
                    {placingShop ? "Cancel" : "Add shop"}
                  </Text>
                  <Text style={[styles.pinShopButtonArrow, placingShop && styles.pinShopButtonTextActive]}>
                    {placingShop ? "×" : "+"}
                  </Text>
                </Pressable>
              </View>
              {placingShop && (
                <View style={styles.pinForm}>
                  <Text style={styles.formLabel}>SHOP NAME</Text>
                  <TextInput
                    value={newShopName}
                    onChangeText={setNewShopName}
                    placeholder="e.g. Maya's Corner Store"
                    placeholderTextColor="#9698a1"
                    style={styles.formInput}
                    accessibilityLabel="Shop name"
                  />
                  <Text style={styles.formLabel}>CATEGORY</Text>
                  <TextInput
                    value={newShopCategory}
                    onChangeText={setNewShopCategory}
                    placeholder="e.g. Grocery, Cafe"
                    placeholderTextColor="#9698a1"
                    style={styles.formInput}
                    accessibilityLabel="Shop category"
                  />
                  <View style={styles.pinCoordinates}>
                    <Text style={styles.pinCoordinatesLabel}>PIN LOCATION</Text>
                    <Text style={styles.pinCoordinatesValue}>
                      {draftLocation
                        ? `${draftLocation.latitude.toFixed(5)}, ${draftLocation.longitude.toFixed(5)}`
                        : "Tap the map or use your current location"}
                    </Text>
                  </View>
                  <Pressable style={styles.useLocationButton} onPress={() => void useMyLocation()}>
                    <Text style={styles.useLocationButtonText}>Use current location</Text>
                  </Pressable>
                  <Pressable style={styles.savePinButton} onPress={() => void saveShopPin()}>
                    <Text style={styles.savePinButtonText}>Save shop pin</Text>
                  </Pressable>
                  <Text style={styles.localSaveNote}>This pin is saved on this device only. A shared shop directory needs a backend.</Text>
                </View>
              )}
              <View style={styles.selectedCard}>
                <View style={[styles.selectedIcon, { backgroundColor: shop.color }]}><Text style={styles.selectedEmoji}>{shop.icon}</Text></View>
                <View style={styles.selectedCopy}>
                  <Text style={styles.selectedKicker}>CURRENTLY TUNED IN</Text>
                  <Text style={styles.selectedName}>{shop.name}</Text>
                  <Text style={styles.selectedAddress}>{shop.address}</Text>
                </View>
                <View style={styles.signalBars}>
                  <View style={[styles.signalBar, { height: 7 }]} />
                  <View style={[styles.signalBar, { height: 12 }]} />
                  <View style={[styles.signalBar, { height: 17 }]} />
                  <View style={[styles.signalBar, { height: 11 }]} />
                </View>
              </View>
              <View style={styles.mapBottomRow}>
                <Text style={styles.mapBottomHint}>Select any pin to tune in</Text>
                <Pressable
                  style={styles.mapTalkButton}
                  onPress={() => {
                    setScreen("conversation");
                    void startListening();
                  }}
                >
                  <Mic size={14} color="#171717" />
                  <Text style={styles.mapTalkButtonText}>Talk</Text>
                </Pressable>
              </View>
            </>
          )}

          {screen === "conversation" && (
            <View style={styles.contentPanel}>
              <View style={styles.panelHeading}><MessageCircle size={19} color="#b4abff" /><Text style={styles.panelTitle}>Conversation</Text></View>
              <Text style={styles.conversationShop}>{shop.name}</Text>
              <Text style={styles.messageAgent}>{reply}</Text>
              {transcript ? <Text style={styles.messageYou}>{transcript}</Text> : <Text style={styles.conversationHint}>Say “Do you have milk?” to get started.</Text>}
            </View>
          )}

          {screen === "gestures" && (
            <View style={styles.contentPanel}>
              <View style={styles.panelHeading}><Waves size={19} color="#a6f2d6" /><Text style={styles.panelTitle}>Gesture Lab</Text></View>
              <Text style={styles.panelDescription}>Try hands-free controls using phone motion sensors. Supported AirPods head motion is available on iOS.</Text>
              <Pressable style={styles.motionButton} onPress={() => void enablePhoneMotion()}>
                <Text style={styles.motionButtonText}>
                  {phoneMotionEnabled ? "Stop Phone Motion" : "Enable Phone Motion"}
                </Text>
                <Text style={styles.motionButtonArrow}>↗</Text>
              </Pressable>
              <View style={styles.gestureRow}><Text style={styles.gestureGlyph}>↔</Text><Text style={styles.gestureText}>Turn left/right</Text><Text style={styles.gestureAction}>SELECT</Text></View>
              <View style={styles.gestureRow}><Text style={styles.gestureGlyph}>↕</Text><Text style={styles.gestureText}>Double nod</Text><Text style={styles.gestureAction}>WAKE</Text></View>
              <View style={styles.gestureRow}><Text style={styles.gestureGlyph}>⤺</Text><Text style={styles.gestureText}>Double shake</Text><Text style={styles.gestureAction}>END</Text></View>
            </View>
          )}

          {screen === "settings" && (
            <View style={styles.contentPanel}>
              <View style={styles.panelHeading}><Settings size={19} color="#ffd18c" /><Text style={styles.panelTitle}>Settings</Text></View>
              <Text style={styles.settingLabel}>DEVICE</Text><Text style={styles.settingValue}>{Platform.OS === "web" ? "Browser preview" : Platform.OS === "android" ? "Native Android" : "Native iPhone"}</Text>
              <Text style={styles.settingLabel}>ACTIVE AGENT</Text><Text style={styles.settingValue}>{shop.name}</Text>
              <Text style={styles.settingLabel}>VOICE</Text><Text style={styles.settingValue}>English · India</Text>
              <Text style={styles.panelDescription}>Phone-motion gestures work in the browser after motion permission is enabled. Native AirPods head tracking needs the iOS development build.</Text>
              <Pressable style={styles.motionButton} onPress={() => setScreen("gestures")}>
                <Text style={styles.motionButtonText}>Open Gesture Lab</Text>
                <Text style={styles.motionButtonArrow}>↗</Text>
              </Pressable>
              <Text style={styles.settingLabel}>HEADPHONE CONTROLS</Text>
              <Text style={styles.panelDescription}>Headphone tap gestures vary by model and are not exposed consistently to apps. Use phone motion or the in-app controls for now.</Text>
            </View>
          )}

          <View style={styles.actionDock}>
            <Pressable
              style={[styles.listenButton, listening && styles.listening]}
              onPress={() => {
                if (listening && Platform.OS === "web") browserRecognitionRef.current?.stop();
                else if (listening) ExpoSpeechRecognitionModule.abort();
                else void startListening();
              }}
            >
              <LinearGradient colors={listening ? ["#ff6788", "#ff825d"] : ["#d6ff83", "#9cf5c3"]} style={styles.listenGradient}>
                {listening ? <Waves size={20} color="#35152b" /> : <Mic size={20} color="#15202c" />}
                <Text style={styles.listenText}>{listening ? "Listening to you…" : "Tap or nod to speak"}</Text>
                <View style={styles.listenArrow}><Text style={styles.listenArrowText}>↗</Text></View>
              </LinearGradient>
            </Pressable>
            <Pressable style={styles.replayButton} onPress={speakReply}>
              <Text style={styles.replayLabel}>REPLAY LAST REPLY</Text>
            </Pressable>
          </View>

          <Text style={styles.footerStatus}>{status}</Text>
        </ScrollView>
        <BlurView intensity={78} tint="light" style={styles.glassNav}>
          <View
            style={styles.glassNavInner}
            onLayout={(event) => setNavWidth(event.nativeEvent.layout.width)}
          >
            {navWidth > 0 && (
              <Animated.View
                pointerEvents="none"
                style={[
                  styles.liquidSelection,
                  {
                    width: Math.max(0, (navWidth - 16) / 4),
                    transform: [
                      {
                        translateX: navPosition.interpolate({
                          inputRange: [0, 1, 2, 3],
                          outputRange: [0, (navWidth - 16) / 4, ((navWidth - 16) / 4) * 2, ((navWidth - 16) / 4) * 3],
                        }),
                      },
                      { scaleX: navSquash },
                    ],
                  },
                ]}
              >
                <LinearGradient
                  colors={["#ffffffed", "#ffffffa8", "#f7f8fc9c"]}
                  style={styles.liquidSelectionFill}
                >
                  <View style={styles.liquidTopShine} />
                  <View style={styles.liquidBottomRefraction} />
                </LinearGradient>
              </Animated.View>
            )}
            {([
              ["radar", Compass, "Explore"],
              ["map", MapIcon, "Map"],
              ["conversation", MessageCircle, "Talk"],
              ["settings", Settings, "Settings"],
            ] as const).map(([item, Icon, label]) => {
              const active = screen === item;
              return (
                <Pressable
                  key={item}
                  style={styles.navItem}
                  onPress={() => {
                    if (screen !== item) {
                      void Haptics.selectionAsync();
                      setScreen(item);
                    }
                  }}
                >
                  <View style={[styles.navIconWrap, active && styles.navIconActive]}>
                    <Icon size={18} color={active ? "#171717" : "#777984"} strokeWidth={active ? 2.5 : 1.8} />
                  </View>
                  <Text style={[styles.navText, active && styles.navTextActive]}>{label}</Text>
                </Pressable>
              );
            })}
          </View>
        </BlurView>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: "#f5f5f7" },
  background: { flex: 1, backgroundColor: "#f5f5f7" },
  container: { minHeight: "100%", alignItems: "stretch", paddingHorizontal: 22, paddingTop: 10, paddingBottom: 118, maxWidth: 620, width: "100%", alignSelf: "center" },
  topBar: { flexDirection: "row", alignItems: "center", paddingTop: 6 },
  brandMark: { width: 38, height: 38, borderRadius: 14, backgroundColor: "#d6ff83", alignItems: "center", justifyContent: "center", transform: [{ rotate: "-7deg" }] },
  brandTextWrap: { marginLeft: 10, flex: 1 },
  brand: { color: "#111", fontSize: 12, fontWeight: "900", letterSpacing: 2 },
  brandSub: { marginTop: 2, color: "#8a8a91", fontSize: 8, fontWeight: "700", letterSpacing: 1.8 },
  headphoneButton: { width: 40, height: 40, borderRadius: 15, backgroundColor: "#fff", borderWidth: 1, borderColor: "#e5e5ea", alignItems: "center", justifyContent: "center" },
  heroRow: { marginTop: 28, flexDirection: "row", alignItems: "flex-end", justifyContent: "space-between" },
  mapHero: { marginTop: 22, marginBottom: 14, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
  mapHeroCopy: { flex: 1 },
  mapHeroTitle: { marginTop: 5, color: "#111", fontSize: 27, lineHeight: 32, fontWeight: "800", letterSpacing: -1 },
  mapCountPill: { width: 58, height: 58, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: "#d6ff83" },
  mapCountNumber: { color: "#171717", fontSize: 20, lineHeight: 22, fontWeight: "900" },
  mapCountLabel: { marginTop: 2, color: "#536e24", fontSize: 7, letterSpacing: 1, fontWeight: "900" },
  heroCopy: { flex: 1 },
  eyebrow: { color: "#777984", fontSize: 9, fontWeight: "800", letterSpacing: 2 },
  title: { marginTop: 6, color: "#111", fontSize: 31, lineHeight: 36, fontWeight: "800", letterSpacing: -1.2 },
  titleAccent: { color: "#688c26" },
  subtitle: { marginTop: 6, color: "#6e6e73", fontSize: 12 },
  mapSectionHeading: { marginTop: 22, marginBottom: 12, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  mapSectionTitle: { color: "#111", fontSize: 17, fontWeight: "800", letterSpacing: -0.3 },
  mapSectionSubtitle: { marginTop: 4, color: "#777984", fontSize: 10, fontWeight: "600" },
  mapPreview: { height: 230, marginTop: 20, overflow: "hidden", borderRadius: 28, backgroundColor: "#eaf3dc", borderWidth: 1, borderColor: "#e0e7d8" },
  previewGrid: { position: "absolute", left: 0, right: 0, top: 0, bottom: 0, overflow: "hidden", backgroundColor: "#eaf3dc" },
  previewRoadHorizontal: { position: "absolute", left: -20, right: -20, top: "48%", height: 38, backgroundColor: "#fff", transform: [{ rotate: "-12deg" }] },
  previewRoadVertical: { position: "absolute", top: -30, bottom: -30, left: "54%", width: 32, backgroundColor: "#fff", transform: [{ rotate: "22deg" }] },
  previewBlock: { position: "absolute", width: 90, height: 58, borderRadius: 18, backgroundColor: "#d9e8ca", opacity: 0.75 },
  previewBlockOne: { left: "4%", top: "12%", transform: [{ rotate: "-10deg" }] },
  previewBlockTwo: { right: "4%", top: "12%", width: 108, height: 74, transform: [{ rotate: "12deg" }] },
  previewBlockThree: { right: "15%", bottom: "8%", width: 82, height: 52, transform: [{ rotate: "-8deg" }] },
  previewOrbit: { position: "absolute", left: "43%", top: "31%", width: 62, height: 62, borderRadius: 31, borderWidth: 1, borderColor: "#77904e88", borderStyle: "dashed", alignItems: "center", justifyContent: "center" },
  previewYou: { width: 18, height: 18, borderRadius: 9, backgroundColor: "#5385f5", borderWidth: 4, borderColor: "#fff", shadowColor: "#5385f5", shadowOpacity: 0.4, shadowRadius: 10, elevation: 3 },
  previewAgent: { position: "absolute", width: 32, height: 32, borderRadius: 12, borderWidth: 2, borderColor: "#fff", alignItems: "center", justifyContent: "center", shadowColor: "#111", shadowOpacity: 0.16, shadowRadius: 8, elevation: 3 },
  previewAgentEmoji: { fontSize: 15 },
  previewOverlay: { position: "absolute", left: 12, right: 12, bottom: 12, minHeight: 68, flexDirection: "row", alignItems: "center", paddingHorizontal: 15, paddingVertical: 11, borderRadius: 21, backgroundColor: "#ffffffed", borderWidth: 1, borderColor: "#ffffff" },
  previewCopy: { flex: 1 },
  previewEyebrow: { color: "#728044", fontSize: 8, letterSpacing: 1.25, fontWeight: "900" },
  previewTitle: { marginTop: 4, color: "#171717", fontSize: 14, fontWeight: "800" },
  previewArrow: { width: 38, height: 38, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: "#d6ff83" },
  exploreHeading: { marginTop: 23, marginBottom: 10, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  textLink: { paddingVertical: 8, paddingHorizontal: 10 },
  textLinkLabel: { color: "#667f32", fontSize: 9, letterSpacing: 1, fontWeight: "900" },
  agentList: { gap: 8 },
  agentListItem: { minHeight: 66, flexDirection: "row", alignItems: "center", paddingHorizontal: 11, paddingVertical: 9, borderRadius: 20, backgroundColor: "#fff", borderWidth: 1, borderColor: "#e8e8ec" },
  agentListItemActive: { borderColor: "#b7d77f", backgroundColor: "#fbfff4" },
  agentListIcon: { width: 42, height: 42, borderRadius: 15, alignItems: "center", justifyContent: "center" },
  agentListEmoji: { fontSize: 21 },
  agentListCopy: { flex: 1, marginLeft: 11 },
  agentListName: { color: "#171717", fontSize: 13, fontWeight: "800" },
  agentListCategory: { marginTop: 3, color: "#777984", fontSize: 10 },
  agentListAction: { paddingHorizontal: 9, color: "#7c8b62", fontSize: 8, letterSpacing: 0.8, fontWeight: "900" },
  mapDataNote: { marginTop: 12, marginBottom: 4, paddingHorizontal: 6 },
  mapDataNoteText: { color: "#85858d", fontSize: 9, lineHeight: 14, textAlign: "center" },
  mapToolbar: { marginTop: 12, marginBottom: 10, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  mapToolbarLabel: { flexDirection: "row", alignItems: "center", gap: 7, paddingHorizontal: 11, paddingVertical: 9, borderRadius: 15, backgroundColor: "#fff", borderWidth: 1, borderColor: "#e5e5ea" },
  mapLiveDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: "#91bf46" },
  mapToolbarText: { color: "#41434a", fontSize: 8, letterSpacing: 1, fontWeight: "900" },
  mapActions: { marginTop: 12, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  mapActionCopy: { flex: 1 },
  mapActionCaption: { marginTop: 3, color: "#777984", fontSize: 9 },
  mapBottomRow: { marginTop: 9, marginBottom: 8, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  mapBottomHint: { color: "#777984", fontSize: 10, fontWeight: "600" },
  mapTalkButton: { flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 9, paddingHorizontal: 14, borderRadius: 14, backgroundColor: "#d6ff83" },
  mapTalkButtonText: { color: "#171717", fontSize: 11, fontWeight: "900" },
  locationButton: { flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 9, paddingHorizontal: 11, borderRadius: 16, backgroundColor: "#fff", borderWidth: 1, borderColor: "#e5e5ea" },
  locationButtonText: { color: "#202127", fontSize: 10, fontWeight: "800" },
  shopActions: { marginTop: 13, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 },
  shopActionsTitle: { flex: 1, color: "#45464e", fontSize: 12, fontWeight: "700" },
  pinShopButton: { minWidth: 116, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, paddingVertical: 10, paddingHorizontal: 13, borderRadius: 15, backgroundColor: "#d6ff83" },
  pinShopButtonActive: { backgroundColor: "#171717" },
  pinShopButtonText: { color: "#171717", fontSize: 11, fontWeight: "900" },
  pinShopButtonTextActive: { color: "#fff" },
  pinShopButtonArrow: { color: "#171717", fontSize: 18, fontWeight: "700", lineHeight: 20 },
  pinForm: { marginTop: 12, padding: 16, borderRadius: 22, backgroundColor: "#fff", borderWidth: 1, borderColor: "#e5e5ea" },
  formLabel: { marginTop: 5, marginBottom: 7, color: "#777984", fontSize: 8, letterSpacing: 1.3, fontWeight: "900" },
  formInput: { minHeight: 44, paddingHorizontal: 12, borderWidth: 1, borderColor: "#e5e5ea", borderRadius: 13, color: "#171717", fontSize: 13, backgroundColor: "#fcfcfd" },
  pinCoordinates: { marginTop: 14, padding: 12, borderRadius: 14, backgroundColor: "#f5f5f7" },
  pinCoordinatesLabel: { color: "#777984", fontSize: 8, letterSpacing: 1.1, fontWeight: "900" },
  pinCoordinatesValue: { marginTop: 5, color: "#202127", fontSize: 11, fontWeight: "700" },
  useLocationButton: { alignSelf: "flex-start", marginTop: 10, paddingVertical: 8, paddingHorizontal: 11, borderRadius: 12, backgroundColor: "#eef4e4" },
  useLocationButtonText: { color: "#405a1d", fontSize: 10, fontWeight: "800" },
  savePinButton: { alignItems: "center", marginTop: 12, paddingVertical: 13, borderRadius: 15, backgroundColor: "#171717" },
  savePinButtonText: { color: "#fff", fontSize: 12, fontWeight: "900" },
  localSaveNote: { marginTop: 10, color: "#777984", fontSize: 9, lineHeight: 14 },
  livePill: { flexDirection: "row", alignItems: "center", paddingVertical: 7, paddingHorizontal: 10, borderRadius: 20, backgroundColor: "#fff", borderWidth: 1, borderColor: "#e5e5ea", marginBottom: 3 },
  liveDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: "#7fb436", marginRight: 6 },
  liveDotActive: { backgroundColor: "#ff7896" },
  liveText: { color: "#33343a", fontSize: 9, letterSpacing: 1, fontWeight: "800" },
  radar: { height: 336, marginTop: 22, borderRadius: 30, backgroundColor: "#fff", overflow: "hidden", borderWidth: 1, borderColor: "#e5e5ea", shadowColor: "#222", shadowOpacity: 0.04, shadowRadius: 14, elevation: 2 },
  radarGlow: { position: "absolute", width: 290, height: 290, borderRadius: 145, alignSelf: "center", top: 24, backgroundColor: "#f0f3ff", opacity: 0.9 },
  orbit: { position: "absolute", borderWidth: 1, borderColor: "#cfd1dc", borderStyle: "dashed", borderRadius: 200, alignSelf: "center" },
  orbitOuter: { width: 286, height: 286, top: 20, opacity: 0.55 },
  orbitInner: { width: 180, height: 180, top: 74, opacity: 0.45 },
  crosshairHorizontal: { position: "absolute", left: 18, right: 18, top: "51%", height: 1, backgroundColor: "#a8aab4", opacity: 0.18 },
  crosshairVertical: { position: "absolute", top: 18, bottom: 18, left: "50%", width: 1, backgroundColor: "#a8aab4", opacity: 0.18 },
  centerOrb: { position: "absolute", alignSelf: "center", left: "50%", top: "49%", width: 64, alignItems: "center", transform: [{ translateX: -32 }, { translateY: -28 }] },
  centerOrbGradient: { width: 52, height: 52, borderRadius: 26, alignItems: "center", justifyContent: "center", borderWidth: 3, borderColor: "#fff4d0" },
  youLabel: { marginTop: 4, color: "#777984", fontSize: 8, fontWeight: "900", letterSpacing: 1.5 },
  agent: { position: "absolute", width: 92, alignItems: "center", marginLeft: -46, marginTop: -22 },
  agentHalo: { position: "absolute", top: -8, width: 67, height: 67, borderRadius: 34 },
  agentOrb: { width: 50, height: 50, borderRadius: 20, alignItems: "center", justifyContent: "center", borderWidth: 2, borderColor: "#ffffff", shadowColor: "#000", shadowOpacity: 0.15, shadowRadius: 12, elevation: 5 },
  agentOrbActive: { borderWidth: 2.5, borderColor: "#fff" },
  agentEmoji: { fontSize: 23 },
  agentName: { marginTop: 6, width: 104, textAlign: "center", color: "#777984", fontSize: 9, fontWeight: "700" },
  agentNameActive: { color: "#111", fontWeight: "900" },
  agentDistance: { marginTop: 2, color: "#8d909b", fontSize: 7, letterSpacing: 1.1, fontWeight: "900" },
  radarCaption: { position: "absolute", bottom: 13, alignSelf: "center", color: "#777984", fontSize: 8, letterSpacing: 1.6, fontWeight: "800" },
  selectedCard: { flexDirection: "row", alignItems: "center", marginTop: 12, padding: 13, borderRadius: 22, backgroundColor: "#fff", borderWidth: 1, borderColor: "#e5e5ea", shadowColor: "#222", shadowOpacity: 0.04, shadowRadius: 10, elevation: 1 },
  selectedIcon: { width: 46, height: 46, borderRadius: 16, alignItems: "center", justifyContent: "center" },
  selectedEmoji: { fontSize: 23 },
  selectedCopy: { marginLeft: 12, flex: 1 },
  selectedKicker: { color: "#777984", fontSize: 8, letterSpacing: 1.3, fontWeight: "800" },
  selectedName: { marginTop: 3, color: "#111", fontSize: 16, fontWeight: "800" },
  selectedAddress: { marginTop: 2, color: "#6e6e73", fontSize: 10 },
  signalBars: { flexDirection: "row", alignItems: "flex-end", height: 18, gap: 3 },
  signalBar: { width: 3, borderRadius: 2, backgroundColor: "#85b93b" },
  hintRow: { flexDirection: "row", alignItems: "center", marginTop: 11, paddingHorizontal: 4 },
  hintIcon: { width: 26, height: 26, borderRadius: 9, backgroundColor: "#fff", borderWidth: 1, borderColor: "#e5e5ea", alignItems: "center", justifyContent: "center" },
  hintText: { marginLeft: 9, color: "#6e6e73", fontSize: 10, flex: 1 },
  contentPanel: { marginTop: 22, minHeight: 335, padding: 20, borderRadius: 28, backgroundColor: "#fff", borderWidth: 1, borderColor: "#e5e5ea", shadowColor: "#222", shadowOpacity: 0.04, shadowRadius: 14, elevation: 1 },
  panelHeading: { flexDirection: "row", alignItems: "center", gap: 10, marginBottom: 20 },
  panelTitle: { color: "#111", fontSize: 20, fontWeight: "800" },
  conversationShop: { color: "#688c26", fontSize: 12, fontWeight: "800" },
  messageAgent: { alignSelf: "flex-start", marginTop: 13, maxWidth: "88%", padding: 14, borderRadius: 18, borderBottomLeftRadius: 5, backgroundColor: "#f0f0f3", color: "#1c1c1e", fontSize: 15, lineHeight: 22 },
  messageYou: { alignSelf: "flex-end", marginTop: 12, maxWidth: "88%", padding: 14, borderRadius: 18, borderBottomRightRadius: 5, backgroundColor: "#e7f4d5", color: "#1d2730", fontSize: 14, lineHeight: 21, fontWeight: "600" },
  conversationHint: { marginTop: 12, color: "#6e6e73", fontSize: 12 },
  panelDescription: { marginBottom: 18, color: "#6e6e73", fontSize: 12, lineHeight: 18 },
  motionButton: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 15, paddingVertical: 13, borderRadius: 16, backgroundColor: "#111", marginBottom: 17 },
  motionButtonText: { color: "#fff", fontSize: 13, fontWeight: "900" },
  motionButtonArrow: { color: "#fff", fontSize: 18, fontWeight: "800" },
  gestureRow: { flexDirection: "row", alignItems: "center", paddingVertical: 10, borderTopWidth: 1, borderTopColor: "#ececf0" },
  gestureGlyph: { width: 34, color: "#688c26", fontSize: 21, fontWeight: "700" },
  gestureText: { flex: 1, color: "#222", fontSize: 12, fontWeight: "700" },
  gestureAction: { color: "#777984", fontSize: 8, letterSpacing: 1.2, fontWeight: "900" },
  settingLabel: { marginTop: 16, color: "#777984", fontSize: 8, letterSpacing: 1.5, fontWeight: "900" },
  settingValue: { marginTop: 5, color: "#111", fontSize: 14, fontWeight: "700" },
  actionDock: { marginTop: 17, padding: 7, borderRadius: 24, backgroundColor: "#fff", borderWidth: 1, borderColor: "#e5e5ea", shadowColor: "#222", shadowOpacity: 0.06, shadowRadius: 12, elevation: 2 },
  listenButton: { width: "100%", overflow: "hidden", borderRadius: 18 },
  listening: { opacity: 0.95 },
  listenGradient: { minHeight: 56, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 10, paddingHorizontal: 15 },
  listenText: { color: "#111", fontSize: 14, fontWeight: "900", textTransform: "capitalize" },
  listenArrow: { position: "absolute", right: 13, width: 30, height: 30, borderRadius: 11, backgroundColor: "#ffffff80", alignItems: "center", justifyContent: "center" },
  listenArrowText: { color: "#18202c", fontSize: 17, fontWeight: "800" },
  replayButton: { alignItems: "center", paddingVertical: 10 },
  replayLabel: { color: "#777984", fontSize: 8, letterSpacing: 1.5, fontWeight: "900" },
  glassNav: { position: "absolute", left: 18, right: 18, bottom: 14, height: 76, borderRadius: 27, overflow: "hidden", borderWidth: 1, borderColor: "#ffffffd9", backgroundColor: "#ffffff80", shadowColor: "#444", shadowOpacity: 0.18, shadowRadius: 24, shadowOffset: { width: 0, height: 9 }, elevation: 9 },
  glassNavInner: { flex: 1, position: "relative", flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingHorizontal: 8, backgroundColor: "#ffffff55" },
  liquidSelection: { position: "absolute", left: 8, top: 5, bottom: 5, borderRadius: 22, shadowColor: "#454957", shadowOpacity: 0.14, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 3 },
  liquidSelectionFill: { flex: 1, overflow: "hidden", borderRadius: 22, borderWidth: 1, borderColor: "#ffffff", alignItems: "center", justifyContent: "center" },
  liquidTopShine: { position: "absolute", left: 9, right: 9, top: 1, height: 1, borderRadius: 1, backgroundColor: "#fff" },
  liquidBottomRefraction: { position: "absolute", left: 10, right: 10, bottom: 1, height: 1, borderRadius: 1, backgroundColor: "#d8dbe5" },
  navItem: { flex: 1, zIndex: 1, alignItems: "center", justifyContent: "center", height: "100%" },
  navIconWrap: { width: 42, height: 34, borderRadius: 16, alignItems: "center", justifyContent: "center" },
  navIconActive: { backgroundColor: "transparent" },
  navText: { marginTop: 3, color: "#777984", fontSize: 9, fontWeight: "700" },
  navTextActive: { color: "#171717", fontWeight: "900" },
  footerStatus: { marginTop: 9, textAlign: "center", color: "#777984", fontSize: 8 },
});