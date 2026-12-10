using Elora.SDK.Editor.Configuration;
using UnityEditor;

namespace Elora.SDK.Xsolla.Editor
{
    [InitializeOnLoad]
    public class XsollaBridgeFilter
    {
        public const string BridgePath = "Packages/com.elora.sdk.xsolla/Runtime/Plugins/WebGL/elorasdk.xsolla.jspre";

        private readonly SettingsAssetService _settings = new SettingsAssetService();

        static XsollaBridgeFilter()
        {
            EditorApplication.delayCall += new XsollaBridgeFilter().Register;
        }

        public void Register()
        {
            if (AssetImporter.GetAtPath(BridgePath) is PluginImporter importer)
            {
                importer.SetIncludeInBuildDelegate(pluginPath => IsIncluded(ActiveConfiguration()));
            }
        }

        public bool IsIncluded(SdkConfiguration configuration)
        {
            return configuration != null && configuration.Payments is XsollaPaymentsProvider;
        }

        private SdkConfiguration ActiveConfiguration()
        {
            EloraSDKSettings settings = _settings.Find();
            return settings == null ? null : settings.ActiveConfiguration;
        }
    }
}
