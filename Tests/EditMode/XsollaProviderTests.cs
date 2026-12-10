using System;
using System.Linq;
using System.Reflection;
using Elora.SDK.Editor.Configuration;
using Elora.SDK.Xsolla.Editor;
using UnityEngine;
using Elora.SDK.Providers;
using NUnit.Framework;

namespace Elora.SDK.Xsolla.Tests
{
    public class XsollaProviderTests
    {
        [Test]
        public void ProviderIsOfferedOnlyOnCrazyGames()
        {
            ProviderPlatformsAttribute platforms = (ProviderPlatformsAttribute)Attribute.GetCustomAttribute(typeof(XsollaPaymentsProvider), typeof(ProviderPlatformsAttribute));

            CollectionAssert.AreEqual(new[] { PlatformId.CrazyGames }, platforms.Platforms);
        }

        [Test]
        public void ProjectIdIsRequired()
        {
            XsollaPaymentsProvider provider = new XsollaPaymentsProvider();

            CollectionAssert.AreEqual(new[] { "Project ID" }, provider.MissingSettings);

            provider.ProjectId = " 123456 ";

            CollectionAssert.IsEmpty(provider.MissingSettings);
            Assert.AreEqual("123456", provider.ProjectId);
        }

        [Test]
        public void SandboxIsOnUntilTurnedOff()
        {
            Assert.IsTrue(new XsollaPaymentsProvider().Sandbox);
        }

        [Test]
        public void ScriptShipsOnlyWhenXsollaIsSelected()
        {
            SdkConfiguration configuration = ScriptableObject.CreateInstance<SdkConfiguration>();
            XsollaBridgeFilter filter = new XsollaBridgeFilter();

            Assert.IsFalse(filter.IsIncluded(null));
            Assert.IsFalse(filter.IsIncluded(configuration));

            Set(configuration, "_payments", new XsollaPaymentsProvider());

            Assert.IsTrue(filter.IsIncluded(configuration));
            UnityEngine.Object.DestroyImmediate(configuration);
        }

        [Test]
        public void EmptyProjectIdIsReportedByTheConfigurationCheck()
        {
            SdkConfiguration configuration = ScriptableObject.CreateInstance<SdkConfiguration>();
            Set(configuration, "_platform", PlatformId.CrazyGames);
            Set(configuration, "_payments", new XsollaPaymentsProvider());

            Assert.IsTrue(new ConfigurationValidator().Validate(configuration).Any(issue => issue.Key == "issue.settingMissing"));

            ((XsollaPaymentsProvider)configuration.Payments).ProjectId = "123456";

            Assert.IsFalse(new ConfigurationValidator().Validate(configuration).Any(issue => issue.Key == "issue.settingMissing"));
            UnityEngine.Object.DestroyImmediate(configuration);
        }

        private static void Set(SdkConfiguration configuration, string field, object value)
        {
            typeof(SdkConfiguration).GetField(field, BindingFlags.Instance | BindingFlags.NonPublic).SetValue(configuration, value);
        }

        [Test]
        public void WithoutBridgePurchaseFails()
        {
            PurchaseResult result = PurchaseResult.Purchased;

            new XsollaPaymentsProvider().Purchase("coins", (purchaseResult, purchase) => result = purchaseResult);

            Assert.AreEqual(PurchaseResult.Failed, result);
        }
    }
}
