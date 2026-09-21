(async () => {
    let [activeTab] = await browser.tabs.query({
        active: true,
        currentWindow: true
    })
    if(!activeTab) return;
    console.log(activeTab)
    
    let domain = new URL(activeTab.url).hostname

    let site = {
        title: activeTab.title,
        favicon: activeTab.favIconUrl,
        url: activeTab.url,
        accessedTimeStamp: Date.now()
    }

    let exisitngData = await browser.storage.local.get([domain])
    let data = [];
    if(exisitngData[domain]){
        data = exisitngData[domain].push(site);
    }else{
        data.push(site);
    }
    console.log(data)
    await browser.storage.local.set({[domain]: data})

})();


