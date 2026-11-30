# Add project specific ProGuard rules here.
# You can control the set of applied configuration files using the
# proguardFiles setting in build.gradle.
#
# For more details, see
#   http://developer.android.com/guide/developing/tools/proguard.html

# If your project uses WebView with JS, uncomment the following
# and specify the fully qualified class name to the JavaScript interface
# class:
#-keepclassmembers class fqcn.of.javascript.interface.for.webview {
#   public *;
#}

# window.androidSystemBars (MainActivity.kt): the page calls setDark by
# name, which R8 can't see, and the WebView only offers methods that still
# carry @JavascriptInterface, so keep both the method and its annotation.
-keepattributes RuntimeVisibleAnnotations
-keepclassmembers class io.github.maxgreat.writingtool.MainActivity$SystemBars {
   @android.webkit.JavascriptInterface public <methods>;
}

# Uncomment this to preserve the line number information for
# debugging stack traces.
#-keepattributes SourceFile,LineNumberTable

# If you keep the line number information, uncomment this to
# hide the original source file name.
#-renamesourcefileattribute SourceFile